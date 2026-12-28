const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store'
};

const edgeRuntime = globalThis as typeof globalThis & {
  Deno: {
    env: { get(name: string): string | undefined };
    serve(handler: (request: Request) => Response | Promise<Response>): void;
  };
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

let cachedGenres: { expiresAt: number; names: Map<number, string> } | null = null;

async function getGenreNames(token: string): Promise<Map<number, string>> {
  if (cachedGenres && cachedGenres.expiresAt > Date.now()) return cachedGenres.names;
  try {
    const url = new URL('https://api.themoviedb.org/3/genre/movie/list');
    url.searchParams.set('language', 'sv-SE');
    const response = await fetch(url, {
      headers: { accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return new Map();
    const payload = await response.json();
    const names = new Map<number, string>();
    if (Array.isArray(payload?.genres)) {
      for (const genre of payload.genres) {
        if (typeof genre?.id === 'number' && typeof genre?.name === 'string') names.set(genre.id, genre.name.slice(0, 60));
      }
    }
    cachedGenres = { names, expiresAt: Date.now() + 24 * 60 * 60 * 1000 };
    return names;
  } catch {
    return new Map();
  }
}

edgeRuntime.Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = request.headers.get('Authorization');
  const apiKey = request.headers.get('apikey');
  const projectUrl = edgeRuntime.Deno.env.get('SUPABASE_URL');
  const tmdbToken = edgeRuntime.Deno.env.get('TMDB_API_READ_ACCESS_TOKEN');
  if (!authorization?.startsWith('Bearer ') || !apiKey || !projectUrl) return json({ error: 'Unauthorized' }, 401);
  if (!tmdbToken) return json({ error: 'TMDb is not configured' }, 503);

  try {
    const userResponse = await fetch(`${projectUrl}/auth/v1/user`, {
      headers: { Authorization: authorization, apikey: apiKey },
      signal: AbortSignal.timeout(8000)
    });
    if (!userResponse.ok) return json({ error: 'Unauthorized' }, 401);
    const user = await userResponse.json();
    if (!user?.id || user.is_anonymous === true || user.app_metadata?.provider === 'anonymous') return json({ error: 'Sign in required' }, 401);

    const body = await request.json();
    const query = typeof body?.query === 'string' ? body.query.trim() : '';
    if (query.length < 2 || query.length > 100) return json({ error: 'Search text must be 2–100 characters' }, 400);

    const url = new URL('https://api.themoviedb.org/3/search/movie');
    url.searchParams.set('query', query);
    url.searchParams.set('include_adult', 'false');
    url.searchParams.set('language', 'sv-SE');
    url.searchParams.set('page', '1');

    const response = await fetch(url, {
      headers: { accept: 'application/json', Authorization: `Bearer ${tmdbToken}` },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return json({ error: 'TMDb search failed' }, 502);

    const payload = await response.json();
    const genreNames = await getGenreNames(tmdbToken);
    const results = Array.isArray(payload?.results) ? payload.results.slice(0, 8).map((movie: Record<string, unknown>) => ({
      id: typeof movie.id === 'number' && Number.isSafeInteger(movie.id) ? movie.id : null,
      title: typeof movie.title === 'string' ? movie.title.slice(0, 160) : '',
      originalTitle: typeof movie.original_title === 'string' ? movie.original_title.slice(0, 160) : '',
      posterPath: typeof movie.poster_path === 'string' && /^\/[A-Za-z0-9._/-]{1,290}$/.test(movie.poster_path) ? movie.poster_path : null,
      genres: Array.isArray(movie.genre_ids)
        ? movie.genre_ids.filter((id: unknown): id is number => typeof id === 'number').map((id: number) => genreNames.get(id)).filter((name: string | undefined): name is string => Boolean(name)).slice(0, 4)
        : []
    })).filter((movie: { id: number | null; title: string }) => movie.id !== null && movie.title) : [];

    return json({ results });
  } catch {
    return json({ error: 'Unable to search movies right now' }, 502);
  }
});
