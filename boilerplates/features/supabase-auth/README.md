# Supabase Auth for React + Vite + TypeScript

From the project root, run `forge add supabase-auth`. Forge includes the `supabase` prerequisite and adds `@supabase/supabase-js` if its declaration is missing.

| Generated file | Purpose |
| --- | --- |
| `.env.example` | Lists the Vite variables used by the client. |
| `src/lib/supabase.ts` | Reads those variables and exports the shared `supabase` client. |
| `src/auth/auth.ts` | Exports `signUp(email, password)`, `signIn(email, password)`, `signOut()`, and `getSession()`. |
| `src/auth/AuthProvider.tsx` | Initializes the session and subscribes to auth changes. |
| `src/auth/useAuth.ts` | Exposes `user`, `session`, and `loading` to components inside the provider. |

## Configure the browser client

Add these entries to `.env.local` in the project root and restart Vite. Use your project's URL and browser publishable key. The generated client reads the key from the variable named `VITE_SUPABASE_ANON_KEY`. An existing legacy anon key also works. Keep secret and service-role keys server-side. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_KEY
```

## Mount the provider manually

In `src/main.tsx`, add the import below and wrap the existing `<App />` inside its current render tree. Keep existing wrappers such as `StrictMode`.

```tsx
import { AuthProvider } from "./auth/AuthProvider";
```

```tsx
<AuthProvider>
  <App />
</AuthProvider>
```

On mount, the provider reads the browser session with `supabase.auth.getSession()`. It updates context on auth changes and unsubscribes when it unmounts. In `src/App.tsx`, import `useAuth` from `"./auth/useAuth"` and the sign-in or sign-out helpers from `"./auth/auth"`. While `loading` is true, show a loading state before deciding which signed-in or signed-out view to render.

## Verify the setup

1. Run `forge add supabase-auth --verify` to check generated files, dependency declarations, and package-manager consistency.
2. Run `forge doctor` to check the local environment variable names and provider usage. A custom entry point can require manual inspection.
3. Run your project's build and start Vite. Using a test account, sign in through your app, refresh the page, and confirm the user is still signed in. Sign out and confirm `useAuth().user` returns to `null`.
