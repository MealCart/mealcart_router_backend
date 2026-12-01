import { messaging as cfg } from '../config/delivery-messaging.js';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { localClock } from '../lib/delivery-events.js';
import { routeJob } from './job-notification-source.service.js';

interface Point {
  lat: number;
  lng: number;
}

interface Waypoint {
  id: string | null;
  position: Point;
  via: boolean;
}

const point = (p: Point) => ({
  location: {
    latLng: {
      latitude: Number(p.lat),
      longitude: Number(p.lng),
    },
  },
});

function valid(p: Point | null | undefined): p is Point {
  return (
    p != null &&
    p.lat != null &&
    p.lng != null &&
    Number.isFinite(Number(p.lat)) &&
    Number.isFinite(Number(p.lng)) &&
    Math.abs(Number(p.lat)) <= 90 &&
    Math.abs(Number(p.lng)) <= 180
  );
}

export async function refreshTrafficEtas(now = new Date()) {
  const clock = localClock(now, cfg.DELIVERY_TIMEZONE);

  const executions = (
    await pool.query(
      `SELECT
         e.*,
         to_char(
           e.plan_created_at AT TIME ZONE 'UTC',
           'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
         ) AS plan_created_at,
         p.stop_arrivals,
         p.via_points,
         p.route_version,
         p.route_depot_id,
         p.plan_date::text AS date
       FROM mealcart_route_execution e
       JOIN route_plans p
         ON p.public_id = e.plan_id
        AND p.created_at::timestamptz = e.plan_created_at
       JOIN drivers d
         ON d.public_id = e.driver_id
        AND d.status = 'Active'
       WHERE e.ended_at IS NULL
         AND p.status = 'Planned'
         AND p.plan_date = $1
         AND e.next_eta_at <= $2::timestamptz
       ORDER BY e.next_eta_at
       LIMIT 20`,
      [clock.date, now.toISOString()],
    )
  ).rows;

  for (const execution of executions) {
    await pool.query(
      `UPDATE mealcart_route_execution
       SET next_eta_at =
         $3::timestamptz + ($4 * interval '1 second')
       WHERE plan_id = $1
         AND plan_created_at = $2`,
      [
        execution.plan_id,
        execution.plan_created_at,
        now.toISOString(),
        cfg.ETA_REFRESH_SECONDS,
      ],
    );

    try {
      const pending = execution.stop_arrivals
        .filter((stop: any) => stop.status === 'Pending')
        .sort((a: any, b: any) => a.seq - b.seq);

      if (!pending.some((stop: any) => stop.stopId !== '__DEPOT__')) {
        await pool.query(
          `UPDATE mealcart_route_execution
           SET ended_at = $3
           WHERE plan_id = $1
             AND plan_created_at = $2`,
          [
            execution.plan_id,
            execution.plan_created_at,
            now.toISOString(),
          ],
        );
        continue;
      }

      const gps = (
        await pool.query(
          `SELECT lat, lng
           FROM mealcart_driver_locations
           WHERE driver_id = $1
             AND tracking_enabled = true
             AND accuracy <= 100
             AND captured_at >
               $2::timestamptz - interval '90 seconds'
             AND received_at >
               $2::timestamptz - interval '90 seconds'`,
          [execution.driver_id, now.toISOString()],
        )
      ).rows[0];

      if (!valid(gps)) {
        throw new Error(
          'Waiting for fresh driver GPS; live ETA is stale',
        );
      }

      const settings = (
        await pool.query(
          `SELECT stop_duration_minutes
           FROM mealcart_route_settings
           WHERE id = 1`,
        )
      ).rows[0];

      if (!settings) {
        throw new Error('Route settings unavailable');
      }

      const depot = (
        await pool.query(
          `SELECT p.lat, p.lng
           FROM drivers d
           JOIN depots p
             ON p.public_id = COALESCE($2::text, d.depot_id)
           WHERE d.public_id = $1`,
          [execution.driver_id, execution.route_depot_id],
        )
      ).rows[0];

      const viaPoints = Array.isArray(execution.via_points)
        ? execution.via_points
        : [];

      const waypoints: Waypoint[] = [];

      for (const stop of pending) {
        const precedingViaPoints = viaPoints.filter((via: any) =>
          stop.stopId === '__DEPOT__'
            ? via.beforeJobId == null
            : via.beforeJobId === stop.stopId,
        );

        for (const via of precedingViaPoints) {
          if (!valid(via.position)) {
            throw new Error(
              'A saved via point has invalid coordinates',
            );
          }

          waypoints.push({
            id: null,
            position: via.position,
            via: true,
          });
        }

        let destination: Point | undefined;

        if (stop.stopId === '__DEPOT__') {
          destination = depot;
        } else {
          const collection = /^STP-C([1-9]\d*)$/.exec(stop.stopId);

          if (collection) {
            destination = (
              await pool.query(
                `SELECT latitude AS lat, longitude AS lng
                 FROM collections
                 WHERE id = $1`,
                [collection[1]],
              )
            ).rows[0];
          } else {
            const job = await routeJob(stop);

            if (!job) {
              throw new Error('No matching delivery job');
            }

            destination = (
              await pool.query(
                `SELECT latitude AS lat, longitude AS lng
                 FROM jobs
                 WHERE do_number = $1`,
                [job.do_number],
              )
            ).rows[0];
          }
        }

        if (!valid(destination)) {
          throw new Error(
            'A remaining stop has no coordinates',
          );
        }

        waypoints.push({
          id: stop.stopId,
          position: destination,
          via: false,
        });
      }

      let origin: Point = {
        lat: Number(gps.lat),
        lng: Number(gps.lng),
      };

      let elapsed = 0;
      let offset = 0;
      const arrivals = new Map<string, number>();

      while (offset < waypoints.length) {
        // Google allows at most 25 intermediate waypoints.
        // Each chunk must finish at a stopover, not a via point.
        let end = Math.min(offset + 26, waypoints.length);

        while (end > offset && waypoints[end - 1].via) {
          end--;
        }

        if (end <= offset) {
          throw new Error(
            'Too many consecutive road via points',
          );
        }

        const chunk = waypoints.slice(offset, end);
        const last = chunk[chunk.length - 1];

        const budget = await pool.query(
          `UPDATE mealcart_route_execution
           SET request_count = CASE
                 WHEN request_day = $3::date
                   THEN request_count + 1
                 ELSE 1
               END,
               request_day = $3::date
           WHERE plan_id = $1
             AND plan_created_at = $2
             AND (
               request_day IS DISTINCT FROM $3::date
               OR request_count < $4
             )
           RETURNING request_count`,
          [
            execution.plan_id,
            execution.plan_created_at,
            clock.date,
            cfg.ETA_MAX_REQUESTS_PER_ROUTE_DAY,
          ],
        );

        if (!budget.rowCount) {
          throw new Error(
            'Daily live ETA request cap reached',
          );
        }

        const requestBody = {
          origin: point(origin),
          destination: point(last.position),
          intermediates: chunk.slice(0, -1).map((waypoint) => ({
            ...point(waypoint.position),
            via: waypoint.via,
          })),
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          optimizeWaypointOrder: false,

          // First chunk: omit departureTime so Google uses "now".
          // Later chunks: use a future time based on the current
          // clock plus accumulated travel and service time.
          ...(elapsed > 0
            ? {
                departureTime: new Date(
                  Date.now() + elapsed * 1000,
                ).toISOString(),
              }
            : {}),
        };

        const response = await fetch(
          'https://routes.googleapis.com/directions/v2:computeRoutes',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Goog-Api-Key': env.GOOGLE_MAPS_API_KEY,
              'X-Goog-FieldMask': 'routes.legs.duration',
            },
            body: JSON.stringify(requestBody),
            signal: AbortSignal.timeout(20000),
          },
        );

        if (!response.ok) {
          const failure = (await response.json().catch(() => null)) as {
            error?: {
              status?: string;
              message?: string;
            };
          } | null;

          const explanation = [
            failure?.error?.status,
            failure?.error?.message,
          ]
            .filter(Boolean)
            .join(': ');

          throw new Error(
            `Google traffic routing rejected request ` +
              `(HTTP ${response.status}): ` +
              (explanation || 'No error details returned'),
          );
        }

        const data: any = await response.json();
        const legs = data.routes?.[0]?.legs;
        const stops = chunk.filter((waypoint) => !waypoint.via);

        if (!Array.isArray(legs) || legs.length !== stops.length) {
          throw new Error(
            'Google traffic leg count did not match remaining stops',
          );
        }

        for (let index = 0; index < stops.length; index++) {
          const duration = String(legs[index].duration ?? '');

          if (!/^\d+(\.\d+)?s$/.test(duration)) {
            throw new Error(
              'Google returned an invalid travel time',
            );
          }

          elapsed += Math.ceil(parseFloat(duration));

          arrivals.set(
            stops[index].id!,
            clock.seconds + elapsed,
          );

          if (stops[index].id !== '__DEPOT__') {
            elapsed += Number(settings.stop_duration_minutes) * 60;
          }
        }

        origin = last.position;
        offset = end;
      }

      const updated = execution.stop_arrivals.map((stop: any) =>
        arrivals.has(stop.stopId)
          ? {
              ...stop,
              liveEtaSeconds: arrivals.get(stop.stopId),
              liveEtaUpdatedAt: now.toISOString(),
              liveEtaSource: 'Google traffic',
            }
          : stop,
      );

      // Timing changes do not change immutable route/proof identity.
      const result = await pool.query(
        `UPDATE route_plans p
         SET stop_arrivals = $4::jsonb,
             updated_at = clock_timestamp()
         WHERE public_id = $1
           AND created_at::timestamptz = $2
           AND route_version = $3
           AND stop_arrivals = $5::jsonb
           AND EXISTS (
             SELECT 1
             FROM mealcart_route_execution e
             WHERE e.plan_id = p.public_id
               AND e.plan_created_at = p.created_at::timestamptz
               AND e.ended_at IS NULL
           )`,
        [
          execution.plan_id,
          execution.plan_created_at,
          execution.route_version,
          JSON.stringify(updated),
          JSON.stringify(execution.stop_arrivals),
        ],
      );

      if (!result.rowCount) {
        throw new Error(
          'Route progress changed during traffic calculation; ' +
            'next tick will retry',
        );
      }

      await pool.query(
        `UPDATE mealcart_route_execution
         SET eta_updated_at = $3,
             last_error = ''
         WHERE plan_id = $1
           AND plan_created_at = $2`,
        [
          execution.plan_id,
          execution.plan_created_at,
          now.toISOString(),
        ],
      );
    } catch (error) {
      await pool.query(
        `UPDATE mealcart_route_execution
         SET last_error = $3
         WHERE plan_id = $1
           AND plan_created_at = $2`,
        [
          execution.plan_id,
          execution.plan_created_at,
          error instanceof Error ? error.message : String(error),
        ],
      );
    }
  }
}