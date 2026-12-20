# AV Schedule

Webapplikation til automatisk planlægning af AV-opgaver i en menighed. Én administrator styrer roller, lydhold, fravær og møder; applikationen genererer et retfærdigt skema, der aldrig bryder de hårde regler.

**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Supabase Postgres · Lucide-ikoner · Vitest

---

## 1. Arkitektur

```
src/
  app/
    (app)/              Beskyttede sider: Oversigt, Skema, Lydhold, Roller, Fravær, Statistik, Indstillinger
    login/              Login-side
    api/                Route handlers (REST). Alle undtagen /api/auth/login kræver session
  proxy.ts              Next.js-proxy (tidl. middleware): beskytter alle sider og API'er
  components/           UI-komponenter (design system i ui.tsx, skemakomponenter i schedule/)
  lib/
    scheduler/          Planlægningsalgoritmen – ren TypeScript uden afhængigheder til DB/UI
      context.ts        Forberedte data og hårde regler (kvalifikation, fravær, ugedage …)
      state.ts          Løbende tællere for fordeling
      scoring.ts        Vægtet omkostningsfunktion (retfærdighed, rotation, ugedage …)
      generator.ts      Søgning: MRV + backtracking pr. møde, lokal forbedring, genstarter
      validate.ts       Konfliktkontrol af enhver tildeling (generering og manuelle ændringer)
      explain.ts        Erstatningsforslag med danske begrundelser
    db/                 SQL-adgang (postgres.js) pr. domæne
    services/           Forretningslogik: generering, manuelle ændringer, statistik, eksport, Sheets
    auth/               Session (signeret JWT i httpOnly-cookie) og legitimationskontrol
supabase/migrations/    SQL-migreringer
tests/                  Vitest-tests af algoritme og forretningsregler
scripts/                migrate.mjs (migreringer) og smoke.mjs (end-to-end-test mod kørende server)
```

UI → API-routes → services → db/scheduler. Algoritmen kender hverken databasen eller brugerfladen og testes isoleret.

### Database

| Tabel | Indhold |
|---|---|
| `roles`, `role_weekdays` | Dynamiske roller, antal personer, farve, rækkefølge, mødedage |
| `role_compatibility`, `role_partners` | Roller der må kombineres / partnerroller (uordnede par) |
| `team_members`, `member_qualifications` | Personer, køn, status, noter, individuelle begrænsninger |
| `spouse_restrictions` (+ `_roles`, `_partner_roles`) | Retningsbestemt ægtefællebegrænsning |
| `absences` | Enkeltdage, perioder og gentagende fravær (hver N. uge) |
| `meeting_days` | Faste mødedage og tidspunkter (standard torsdag og søndag) |
| `meetings`, `meeting_role_overrides` | Konkrete møder (faste og ekstraordinære), aflysning, flytning, lås, rolleoverstyring |
| `schedules` | Skemaperioder med status kladde/offentliggjort |
| `assignments` | Tildelinger pr. møde/rolle/plads, lås, kilde og begrundelse for tomme pladser |
| `app_settings`, `sheets_sync_log` | Indstillinger og Google Sheets-synkroniseringslog |

Historik bevares: personer og roller med tildelinger soft-slettes (`deleted_at`), og `assignments` refererer med `ON DELETE RESTRICT`, så historikken aldrig forsvinder ved en fejl. Ingen data oprettes automatisk – kun standard-mødedagene.

### Planlægningsregler

**Hårde regler (brydes aldrig af algoritmen):** aktiv person · kvalificeret · ikke fravær · tilladt ugedag · månedligt maksimum · én rolle pr. møde medmindre rollerne udtrykkeligt er kompatible · ægtefællebegrænsning · rollernes kapacitet · låste tildelinger og låste møder bevares.

**Præferencer (vægtede, kan justeres under Indstillinger → Avanceret):** retfærdig fordeling i forhold til hver persons *muligheder* (møder hvor personen var tilgængelig og kvalificeret – inkl. historik fra de seneste N måneder) · undgå møder i træk · rotér roller · balancér torsdag/søndag · undgå flere roller pr. møde.

**Algoritme:** For hvert møde løses pladserne med backtracking, hvor roller med færrest kandidater tages først (MRV), og kandidater sorteres efter omkostning. Ægtefælleafhængigheder beskæres tidligt. Herefter forbedres hele perioden lokalt (hvert møde genløses med kendskab til naboerne), og flere genstarter med støj afprøves. Den bedste løsning (færrest tomme pladser, derefter laveste samlede omkostning) gemmes. Der er knudegrænser og en tidsgrænse (standard 4 sek.), så beregningen altid afsluttes. Tomme pladser får en dansk forklaring.

---

## 2. Opsætning lokalt

Krav: Node.js 20.12+ og en Supabase-database (eller lokal Postgres 15+).

```bash
npm install
cp .env.example .env.local      # udfyld værdierne, se nedenfor
npm run db:migrate              # opretter tabellerne
npm run dev                     # http://localhost:3000
```

### Miljøvariabler

| Variabel | Beskrivelse |
|---|---|
| `AUTH_USERNAME` / `AUTH_PASSWORD` | Login (standard `Charlie` / `randers8960`). Kun på serveren. Skift dem her – eksisterende sessioner udløber, når brugernavnet ændres. |
| `SESSION_SECRET` | Mindst 32 tilfældige tegn: `openssl rand -base64 48`. Ændres den, logges alle ud. |
| `DATABASE_URL` | Supabase → **Connect** → *Transaction pooler* (port 6543) til serverless; *Session pooler/direct* virker også. |
| `DATABASE_POOL_SIZE` | Valgfri, standard 5. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY` | Valgfri – til Google Sheets. |

### Supabase

1. Opret et projekt på supabase.com (vælg region EU).
2. Kør migreringen: enten `npm run db:migrate` med `DATABASE_URL` sat, eller `supabase db push` med Supabase CLI, eller indsæt `supabase/migrations/*.sql` i SQL Editor.
3. Applikationen taler direkte med Postgres fra serveren. Row Level Security er slået til uden politikker, så Supabase' offentlige REST-API (anon-nøglen) ikke kan læse data.

### Google Sheets (valgfrit)

1. Google Cloud Console → opret et projekt → aktivér **Google Sheets API**.
2. Opret en **servicekonto** → *Keys* → *Add key* → JSON.
3. Sæt `GOOGLE_SERVICE_ACCOUNT_EMAIL` = `client_email` og `GOOGLE_PRIVATE_KEY` = `private_key` (med `\n` på én linje).
4. Del regnearket med servicekontoens e-mail som **redaktør**, og indsæt linket under Indstillinger → Google Sheets.
5. Synkronisér fra Skema → Eksportér. Kun **offentliggjorte** skemaer sendes. Hvis arket er ændret i Google Sheets siden sidste synkronisering (sammenlignet via hash), skrives der intet, før du bekræfter. Applikationen læser aldrig data tilbage fra arket, så ændringer i Sheets kan ikke overskrive appens data.

---

## 3. Test og kvalitet

```bash
npm test             # Vitest: 28 tests af algoritmen og forretningsreglerne
npm run lint         # ESLint
npm run typecheck    # TypeScript
npm run build        # produktionsbuild
npm run check        # alle fire ovenfor
```

Testene dækker kvalifikationer, fravær (enkelt, periode, gentagende med interval), inaktive personer, dobbeltbookinger, kompatible roller, dynamiske roller, roller med flere personer, kapacitet, ugedags- og månedsbegrænsninger, retningsbestemt ægtefællebegrænsning (inkl. utilgængelig/ukvalificeret ægtefælle), retfærdig fordeling, møder i træk, rolle- og ugedagsrotation, fordeling relativt til tilgængelighed, historisk udligning, låste tildelinger, beskyttelse af offentliggjorte skemaer, umulige skemaer og tidsgrænse.

**End-to-end:** `scripts/smoke.mjs` kører hele arbejdsgangen (login, roller, personer, fravær, generering, erstatninger, lås, byt, offentliggørelse, ekstramøder, duplikering, eksport, statistik, sletning med bevaret historik, CSRF og logout) mod en kørende server med en **tom** database:

```bash
BASE_URL=http://localhost:3000 AUTH_USERNAME=Charlie AUTH_PASSWORD=randers8960 node scripts/smoke.mjs
```

---

## 4. Deployment (Vercel + Supabase)

1. Læg koden i et Git-repository og importér det i Vercel (framework: Next.js).
2. Tilføj miljøvariablerne fra afsnit 2 under *Project → Settings → Environment Variables*. Brug Supabase' **transaction pooler**-URL (port 6543).
3. Kør migreringen én gang mod produktionsdatabasen: `DATABASE_URL=… npm run db:migrate`.
4. Deploy. Sessionscookien er `Secure`, `HttpOnly` og `SameSite=Lax` i produktion.

Andre platforme: enhver Node 20+-vært virker – `npm ci && npm run build && npm start` (port via `PORT`). Kører du uden HTTPS (fx på et internt netværk), sæt `INSECURE_COOKIES=true`; ellers sender browseren ikke sessionscookien.

### Sikkerhed

- Legitimationsoplysninger findes kun i serverens miljøvariabler og kontrolleres i konstant tid; adgangskoden indgår aldrig i klientkode.
- Signeret session (HS256) i httpOnly-cookie, 30 dage. Proxy beskytter alle sider og API'er, og hver API-route kontrollerer sessionen igen.
- Ændrende forespørgsler afvises, hvis `Origin` ikke matcher værten (CSRF-beskyttelse).
- Simpel begrænsning af loginforsøg (10 pr. 15 min. pr. IP pr. serverinstans).
- Al input valideres på serveren med Zod; SQL er parametriseret.
