# Changelog

All notable changes in this workspace compared against `Saidimu-Stephen/sherry-homes-main` (`main`).

## Unreleased — 2026-12-04

### Added
- **Live Payment Gateways & Currency Toggle**
  - `app/lib/paymentGateways.js`: M-Pesa STK Push and Card gateway integration with `USD_TO_KES_RATE` conversion.
  - `app/api/payments/initiate/route.js`, `app/api/payments/status/route.js`, `app/api/payments/stream/route.js`, `app/api/payments/webhook/[provider]/route.js`: Payment initiation, live status polling/SSE streaming, and webhook handling.
  - `app/lib/currencyClient.js`: Client-side `USD` / `KES` currency switcher and price formatter.
- **Auth & Session Infrastructure**
  - `app/lib/authClient.js`: Quota-safe session persistence with in-memory fallback, unified guest/host auth state (`useAuthUser`, `useStudioAuth`), and idle-session cleanup.
  - `app/lib/serverAuth.js`, `app/lib/authOptions.js`: Server-side JWT/NextAuth session verification and role helpers.
- **TavaniHomes Branding Assets**
  - `favicon.ico`, `public/favicon.ico`, `public/images/tavanihomes-icon.png`, `src/assets/images/tavanihomes_emblem_1796110360131.jpg`, `src/assets/images/tavanihomes_logo_1796110358822.jpg`.

### Changed
- **Sign-in, Session Visibility & Hydration**
  - `app/login/page.jsx`, `app/Components/HostStudio.jsx`, `app/register/page.jsx`, `app/forgot-password/page.jsx`, `app/auth/google/page.jsx`: Reliable credential error/success feedback, `noValidate` handling, and post-login redirects.
  - `app/page.jsx`, `app/Header/Header.tsx`, `app/Footer/Footer.tsx`, `app/Components/userProfile.tsx`: Clear signed-in status banner, header profile display without `Sign in` flicker, and hiding `Sign in` / `Create account` controls when signed in.
  - `app/layout.tsx`: Added `suppressHydrationWarning` on `<html>` and `<body>` to prevent browser-extension hydration warnings.
- **Bookings, Payments, Host Studio & API Hardening**
  - `app/bookings/page.jsx`, `app/messages/page.jsx`, `app/Components/HostStudio.jsx`, `app/page.jsx`: M-Pesa + Card checkout, `USD` / `KES` display support, and Host Studio management updates.
  - `app/api/**`, `app/models/**`, `app/lib/seedMongo.js`, `app/lib/store.js`, `app/lib/resetTokens.js`: Server-side authentication checks, payment/booking schema updates, and seeded store updates.
- **Project Configuration & Branding**
  - `app/Components/BrandLogo.tsx`, `app/Components/AuthShell.tsx`: Updated to TavaniHomes branding.
  - `next.config.js`, `package.json`, `.env.example`, `.gitignore`: Updated Next.js config, dependencies, environment variable template, and ignore rules.

### Removed
- `.npmrc`, `next.config.cjs`, `package-lock.json`, `slowbuffer-shim.js`
- `app/lib/authClient.jsx` (replaced by `app/lib/authClient.js`)
- `app/api/trush`, `app/api/util/uasge`
