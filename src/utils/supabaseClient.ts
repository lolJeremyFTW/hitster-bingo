import { createClient } from '@supabase/supabase-js';

/** De client is vastgezet op het hitster-schema, niet op het standaard public. */
type HitsterClient = ReturnType<typeof createHitsterClient>;

/**
 * Supabase-client voor de browser.
 *
 * Let op: dit is Vite, geen Next.js — dus geen @supabase/ssr, geen cookies()
 * en geen server components. Variabelen komen uit import.meta.env en moeten
 * met VITE_ beginnen om in de build terecht te komen.
 *
 * De publishable key hoort thuis in de frontend en komt sowieso in de
 * gebundelde JavaScript terecht; geheimhouden heeft geen zin. Wat de data
 * beschermt is dat de tabellen dicht zitten en alles via functies loopt die om
 * de kamercode vragen (supabase/migrations/002 en 003), niet deze sleutel. De
 * service_role key hoort hier dus nooit.
 *
 * Alles staat in het schema `hitster`, los van andere projecten in dezelfde
 * Supabase-instantie.
 */

/**
 * Zonder deze twee instellingen zijn er geen kamers en speel je op één toestel.
 * Er staat bewust geen vast adres in de code: het vorige project is opgeheven,
 * en een adres dat niet bestaat ziet er in de app uit als een storing.
 */
const SUPABASE_URL: string | undefined = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY: string | undefined = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

/** Liever na acht seconden een duidelijke melding dan eindeloos "Verbinden…" */
const REQUEST_TIMEOUT_MS = 8000;

function createHitsterClient(url: string, key: string) {
  return createClient(url, key, {
    db: { schema: 'hitster' },
    global: {
      fetch: (input, init) =>
        fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) }),
    },
    auth: {
      // Spelers loggen niet in; een kamercode is genoeg
      persistSession: false,
      autoRefreshToken: false,
    },
    realtime: {
      params: { eventsPerSecond: 10 },
    },
  });
}

let client: HitsterClient | null = null;

export function getSupabase(): HitsterClient | null {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return null;
  if (!client) client = createHitsterClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  return client;
}
