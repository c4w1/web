# Basic user flows

The main paths people take through the site, start to finish, and the browser test that
walks each one. Run them with `npm run test:e2e` (after `npx playwright install chromium`
once). They run against `astro dev`; Netlify Identity, the librarian API and Netlify Forms
are stood in for inside the tests (see `tests/e2e/support/portal.ts`).

## Visitors

### 1. Find data in the complete catalog

```mermaid
flowchart LR
  A[Home] -->|Explore the data catalog| B[Complete Catalog]
  B -->|search, filters, map box| C[Matching datasets]
  C -->|click a dataset| D[Data Preview: datasheet, plot, sample rows]
  D -->|Download or Visit provider| E[Provider's site]
```

Test: `visitor-flows.spec.ts` "home, catalog, search, then the data preview for one dataset".

### 2. Use a community library

```mermaid
flowchart LR
  A[Home] -->|Find a Community Library| B[Library list]
  B -->|search a place: Knoxville, Knox County, TN| C[Library home]
  C -->|I am a... Teacher / Student / Community Member| D[Community Catalog for that role]
  D -->|switch role| D
  D -->|click a dataset| E[Data Preview, scoped to the community]
  C -->|Contact the Librarian| F[Contact page]
```

Tests: `visitor-flows.spec.ts` "find the library, choose a role, browse its catalog and switch
roles", "open a dataset from the community catalog", "a visitor who wants to help finds the
co-librarian link".

### 3. Suggest a dataset

```mermaid
flowchart LR
  A[Home, catalog or library] -->|Suggest a dataset| B[Submit form]
  B -->|national-only data| B
  B -->|Submit| C[Netlify Forms] --> D[Submit page: thank-you banner]
```

Tests: `visitor-flows.spec.ts` "from the home page, fill in the form and see the thank-you",
"a national-only dataset is stopped with a reason before it is sent".

The thank-you banner is shown by the page's script from `?submitted=true`. The page is
prebuilt, so reading the query string at build time never showed it.

## Librarians

### 4. Start a library for a county

```mermaid
flowchart LR
  A[Create a Community Library] -->|Register a library| B[Log in]
  B --> C[Register form: name, county, address]
  C -->|county has no library| D[Registered, waiting for approval]
  C -->|county already has one| G[Ask to join that library]
  D -->|Edit details and editors| E[Edit library]
  D -->|My libraries| F[Dashboard: library listed as pending]
  H[Admin dashboard] -->|Approve| I[Library goes live]
```

Tests: `librarian-flows.spec.ts` "create page, log in, register, then see it waiting for
approval", "an admin approves the new library from the dashboard", "a county that already has
a library points to asking to join it".

### 5. Ask to help with an existing library

```mermaid
flowchart LR
  A[Library contact page] -->|Ask to become a co-librarian| B[Log in]
  B --> C[Ask to join form] -->|Ask to join| D[Request sent; editors emailed]
  D -->|My libraries| E[Dashboard: your open requests]
  F[Editor or admin] -->|Approve or Deny| G[Requester emailed]
```

Tests: `librarian-flows.spec.ts` "library's contact page, log in, ask to join, then see the
request". Approving and denying: `admin-co-librarians.spec.ts`.

### 6. Look after a library

```mermaid
flowchart LR
  A[Log in] --> B[My libraries] -->|Edit| C[Edit library]
  C -->|Save changes| D[Saved; public page rebuilds]
  C -->|Add editor| E[Editor added]
```

Tests: `librarian-flows.spec.ts` "dashboard, edit, save a new description and add an editor";
logging in and out: `login.spec.ts`.

Netlify serves the one edit page at `/web/librarian/<slug>/edit/` (`netlify.toml`). `astro dev`
doesn't, so the tests serve that address the same way (`serveNetlifyRewrites`).

## Not covered yet

- Interactive map: drop a pin and list the datasets for that place.
- Lesson plans and community workshops (planned pages under Data Resources).
