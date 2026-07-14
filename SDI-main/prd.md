# Product Requirements Document (PRD)
## Project Name: SDI (Lead Auto Submitter)

---

## 1. Overview & Business Goals

SDI (Lead Auto Submitter) is a local-first, production-ready web application designed to automatically import approved target websites, discover contact/booking pages on those sites, and execute Playwright-driven browser automation to submit marketing or lead information. 

The software operates under two major execution modes:
- **Dry-run Mode:** Navigates, fills inputs, and stops right before submission, saving screenshots to illustrate what fields would have been filled.
- **Live Submission Mode:** Navigates, fills inputs, submits the contact forms or schedules booking widgets, and captures proof of success/failure.

---

## 2. Technology Stack

The application's tech stack is chosen for maximum reliability, speed, and cross-platform portability:

| Layer | Technology | Details |
| :--- | :--- | :--- |
| **Frontend Framework** | Next.js (App Router, React 19) | Underpinned by Tailwind CSS for custom premium styles and HSL color layouts. |
| **Backend & APIs** | Next.js Server Actions | Handles database lookups, session checks, and background runner triggers. |
| **Database ORM** | Prisma ORM | Interfaces client scripts with the SQLite database. |
| **Database Engine** | SQLite | Stores user credentials, targets, leads, job queues, and logs. |
| **Worker Queue (Local)** | SQLite Polling Loop | Default provider matching local installation needs without external services. |
| **Worker Queue (Prod)** | BullMQ (Redis-backed) | For multi-machine deployments and advanced retry logic. |
| **Automation Engine** | Playwright (Chromium headless-shell) | Drives page actions, input injection, and screenshot capture. |
| **Parsing Engine** | SheetJS (xlsx package) | Reads and normalizes bulk Excel imports of website URL documents. |

---

## 3. Database Architecture & Schema Design

Database tables are defined using Prisma schema notation (`prisma/schema.prisma`). The database coordinates queues, audit trails, and execution states:

### 3.1. Core Models

#### `User` (Authentication and Ownership)
- **Role:** Represents accounts registered/authorized in the console.
- **Properties:**
  - `id`: Cuid string.
  - `name`: UTF-8 string (e.g., "Administrator").
  - `email`: Unique email contact.
  - `passwordHash`: Salted/hashed security credential.
- **Relations:** Cascade-deletes all associated `Lead`, `TargetWebsite`, `SubmissionJob`, and `AutomationTransaction` rows.

#### `AutomationTransaction` (Audit Ledger)
- **Role:** Immutable audit trail of automate actions.
- **Properties:**
  - `websiteUrl`: The initial input website.
  - `resolvedUrl`: The terminal page where actions were launched.
  - `targetType`: The type of form detected (e.g., `calendly`, `contact_form`).
  - `status`: Execution state indicator (`success`, `failed`, `dry_run_ready_to_book`, etc.).
  - `errorMessage`: Captured debug stack or runtime failure description.
  - `screenshotPath`: Filesystem path to the captured screenshot.
  - `liveSubmit`: Boolean representing whether it was live or dry-run.

#### `Lead` (Form Payload Values)
- **Role:** Payload injected into form fields.
- **Properties:**
  - `fullName`, `email`, `mobileNumber`, `address`, `message`, `companyName`.

#### `TargetWebsite` (Target Site Database)
- **Role:** Represents the customer prospects imported for mailing.
- **Properties:**
  - `websiteName`: Friendly parse string.
  - `websiteUrl`: Base entrypoint domain.
  - `contactPageUrl`: Discovered or overridden URL where form lives.
  - `status`: State status (`active` / `inactive`).

#### `SubmissionJob` & `SubmissionResult` (Queue Job Groups)
- **Role:** Track batches of automation actions.
- **Properties:**
  - `SubmissionJob`: Group state (`Pending`, `Running`, `Completed`, `Failed`, `Cancelled`).
  - `SubmissionResult`: Child rows mapping the job definition to individual targets, showing status, screenshots, and logs.

#### `DiscoveredSubmissionTarget` (Scraping Results cache)
- **Role:** Stores mapped endpoints with confidence weights to avoid parsing sites multiple times.

#### `SubmissionAttempt` & `SubmissionAttemptLog` (Detailed Browser Executions)
- **Role:** Captures the step-by-step telemetry of the crawler (e.g. "Started automation", "Clicked time slot") with millisecond accuracy.

---

## 4. Key Services & System Components

The core automation and import logic is split into standalone modular services:

### 4.1. Browser Context Pool Manager (`lib/browserPool.ts`)
Creates a headless pool that keeps a reusable browser active to reduce the startup latency of launching browser instances from scratch:
- **Recycling Guard:** Tracks the total number of contexts spawned. Closes and respawns the main Chromium instance when it exceeds `MAX_CONTEXTS_PER_BROWSER = 50` or becomes disconnected.
- **Concurrency Setup:** Standardizes mobile/desktop viewport sizes (1280x720) and injects realistic user-agent headers to evade basic bot countermeasures.

### 4.2. Target Discovery Service (`services/submission-target-discovery.ts`)
Responsible for crawling imported websites to discover where input forms exist:
- **Heuristic Path Matching:** Combines metadata scans with common path lists (`/contact`, `/book-now`, `/request-a-quote`, etc.) to find local URLs.
- **Scoring Engine:** Interrogates link texts, ARIA labels, and href strings to compute a discovery score.
  - *Example:* "contact us" adds 35 points, whereas "mailto:" or "tel:" links subtract 20.
- **Form Evaluation:** Validates HTML DOM templates. Looks for fields with types like `email`, `textarea`, or submit inputs, calculating an element composition weight score (must score $\ge 60$ to qualify as a valid form).
- **External Integration Scanner:** Identifies if a page embeds an iframe belonging to popular service providers (such as Calendly or HubSpot).

### 4.3. Form Submission Automation Engine (`services/contact-form-automation.ts`)
Performs form field identification, value injection, and submission:
- **Field Matching Algorithms:** Analyzes input, textarea, and select elements, checking labels and placeholders against standard lists:
  - *fullName / firstName / lastName:* Regex splits names if split inputs are detected.
  - *email, mobile, address, message, companyName.*
- **Injection Control:** Uses sequential, human-like typing (`pressSequentially` with a 45ms delay per keypress) to trigger change handlers and avoid anti-bot filters.
- **Submit Mechanics:** Searches for submit tags (`button[type="submit"]`, input submit, button texts like "Submit", "Send", "Get in touch") and executes navigation-locked clicks.
- **Success Criteria:** Scrapes screen outputs for validation terms ("thank you", "thanks", "success", "submitted", "sent").

### 4.4. Widgets Scheduler Automation Engines
- **Calendly Scheduler Engine (`services/calendly-booking-automation.ts`):** Identifies Calendly iframes, finds date button elements, selects specified dates (or falls back to the first available date), selects times, fills out invitee information, and clicks the final booking confirmation button.
- **HubSpot Meetings Engine (`services/hubspot-booking-automation.ts`):** Evaluates HubSpot components, manages the dynamic multi-page booking flows, selects slots, types client information, and records success flags.
- **Generic Widget Engine (`services/generic-booking-widget-automation.ts`):** Emulates date-picker schedules using broad selection algorithms.

### 4.5. Multi-Target Automation Dispatcher (`services/multi-target-automation.ts`)
Pairs the Discovery and Automation services:
1. Calls target discovery on a target URL to check for forms/schedulers.
2. Registers/caches discovered endpoints.
3. Loops through each discovered endpoint in priority order and fires the matching automation engine.

### 4.6. Excel import Service (`services/website-import.ts`)
Facilitates bulk target imports:
- Checks files for required spreadsheet structures (verifies that a column named `website` or `websiteUrl` is present).
- Cleans and normalizes URLs (e.g. converting `www.example.com` to `https://example.com` and strip hashes).
- Eliminates duplicate entries relative to the user's database records.

---

## 5. Workflows & Execution Sequences

### 5.1. Target Discovery & Setup Flow

```mermaid
graph TD
    A[Excel Upload or Manual Entry] --> B[Normalize Website URL]
    B --> C{Duplicate Check}
    C -- Yes --> D[Skip Target]
    C -- No --> E[Insert TargetWebsite in DB]
    E --> F[Launch Target Discovery Service]
    F --> G{Form / Widget Found?}
    G -- Yes --> H[Register Discovered Targets with Priority Order]
    G -- No --> I[Save Screenshot, Mark Review Required]
```

### 5.2. Background Queue Execution Lifecycles

SDI supports two queue adapters based on environment setting `QUEUE_PROVIDER`:

#### Option A: Local Polling Queue (SQLite Loop)
Used by default to minimize environment overhead:
1. When a batch job is created, database status is set to `Running` and target rows are set to `Pending`.
2. The local worker (`workers/localQueueWorker.ts`) runs an infinite loop polling the table for `Pending` rows with active `Running` jobs.
3. It claims a row (changing status to `Discovering` -> `Running`), launches Playwright via the browser pool, executes the automation, uploads screenshots locally, and marks the result as `Completed` or `Failed`.
4. The worker checks if all elements of the parent job are done and closes the batch.

#### Option B: Distributed Queue (Redis + BullMQ)
Used in production for high throughput:
1. Submission job creation writes standard records to the DB and pushes jobs into the Redis `automation-queue`.
2. A separate multi-threaded runner process (`workers/queueWorker.ts`) pops items, acquires a browser context from `lib/browserPool.ts`, processes the automation steps, uploads proof screenshots to S3/Cloud Storage, updates SQLite database state, and releases the browser context.

---

## 6. Security & Custom Configurations

Environment settings defined in the `.env` file govern system constraints:

- `DATABASE_URL`: Path to the SQLite local database file (default `file:./dev.db`).
- `AUTH_SECRET`: Secret hash token used to sign NextJS Web cookie session IDs under SHA-256 HMAC encryption. Keep secure in production.
- `STORAGE_PROVIDER`: Options are `local`, `s3`, `r2`, or `supabase` (governs where automation completion screenshots are hosted).
- `WORKER_CONCURRENCY`: Set local worker concurrency limit (1 to 8 concurrent threads).
- `AUTOMATION_TIMEOUT`: Configures runtime boundaries (default `45000`ms) to terminate stuck actions and release memory.
