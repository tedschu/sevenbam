// Saves a server function's failures to the database, where Site health reads them.
// Supabase keeps its own logs for only a day on the free plan.

/** Never throws and never waits long: reporting a failure must not cause another. */
export async function reportError(place: string, problem: string) {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return;
  try {
    await fetch(`${url}/rest/v1/rpc/report_server_error`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_place: place, p_problem: problem }),
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    console.error('Could not save an error report', place);
  }
}

/** Wraps a handler, so an answer of 500 or more, or a crash, is saved before it is returned. */
export function reported<Rest extends unknown[]>(
  place: string, handler: (request: Request, ...rest: Rest) => Response | Promise<Response>,
) {
  return async (request: Request, ...rest: Rest): Promise<Response> => {
    try {
      const response = await handler(request, ...rest);
      if (response.status >= 500) {
        // Our own short codes, such as stripe_unavailable. Anything longer is left out.
        const body = await response.clone().json().catch(() => null) as { error?: unknown } | null;
        const code = typeof body?.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? ` ${body.error}` : '';
        await reportError(place, `Answered ${response.status}${code}`);
      }
      return response;
    } catch (cause) {
      console.error(place, 'crashed', cause instanceof Error ? cause.message : cause);
      await reportError(place, `Crashed: ${cause instanceof Error ? cause.message : 'unknown'}`);
      return Response.json({ error: 'server_error' }, { status: 500 });
    }
  };
}
