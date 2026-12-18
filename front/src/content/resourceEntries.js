// Optional facts (pricingModel, freeTier { available, limits }, openSource, license,
// selfHosted, commercialUseRestrictions, creditCardRequired, platforms, repository,
// and attribution) are omitted unless independently sourced for the listed product.
// `sources` records the evidence for the listing, not an endorsement or certification.
const launchDate = "2026-12-18";

const entry = (record) => ({
  addedAt: launchDate,
  updatedAt: launchDate,
  verifiedAt: launchDate,
  status: "published",
  ...record,
});

export const resourceEntries = [
  entry({
    id: "postgresql",
    slug: "postgresql",
    name: "PostgreSQL",
    category: "databases",
    additionalCategories: ["open-source", "self-hosted"],
    tags: ["SQL", "Data"],
    website: "https://www.postgresql.org/",
    docs: "https://www.postgresql.org/docs/",
    description:
      "A relational SQL database for projects that need consistent transactions, constraints and room to extend the database as their data model grows.",
    details:
      "Start with a few related tables and use foreign keys to express the relationships. If an application also needs document fields or extensions, check how those fit into the same schema before reaching for a second database.",
    sources: [
      {
        url: "https://www.postgresql.org/about/",
        scope: "SQL, transactions, extensibility and open-source status",
      },
    ],
    featured: true,
  }),
  entry({
    id: "supabase",
    slug: "supabase",
    name: "Supabase",
    category: "databases",
    additionalCategories: ["authentication", "object-storage", "apis", "self-hosted"],
    tags: ["SQL", "Data", "Web"],
    website: "https://supabase.com/",
    docs: "https://supabase.com/docs",
    description:
      "A backend platform that pairs PostgreSQL with sign-in, file storage and generated APIs for web or mobile projects.",
    details:
      "Try one flow end to end: sign in, write a row, and read it as the same user. Decide which data should be visible to a signed-out request before making database or storage access part of the frontend.",
    sources: [
      {
        url: "https://supabase.com/docs",
        scope: "Postgres, authentication, storage, Data API and self-hosting",
      },
    ],
  }),
  entry({
    id: "pgvector",
    slug: "pgvector",
    name: "pgvector",
    category: "vector-databases",
    additionalCategories: ["databases", "open-source"],
    tags: ["SQL", "Data", "AI"],
    website: "https://github.com/pgvector/pgvector",
    docs: "https://github.com/pgvector/pgvector#readme",
    description:
      "A PostgreSQL extension for storing embeddings alongside relational records and finding similar vectors through SQL queries.",
    details:
      "Keep your document metadata and embeddings together while prototyping retrieval. Compare an exact search with an indexed approximate search on your own queries before deciding how to trade recall for latency.",
    sources: [
      {
        url: "https://github.com/pgvector/pgvector#readme",
        scope: "Postgres extension, exact and approximate search, and open-source status",
      },
    ],
  }),
  entry({
    id: "vercel",
    slug: "vercel",
    name: "Vercel",
    category: "application-hosting",
    additionalCategories: ["serverless", "static-hosting"],
    tags: ["Deployment", "Web"],
    website: "https://vercel.com/",
    docs: "https://vercel.com/docs",
    description:
      "A hosting platform for web projects that can deploy from Git, preview branch changes and run server-side request handlers.",
    details:
      "Try a pull request preview with a route that reads test data. If the app relies on functions, check their runtime and duration limits before moving maintenance jobs or background work into them.",
    sources: [
      { url: "https://vercel.com/docs", scope: "Git deploys, previews, CDN and framework hosting" },
      {
        url: "https://vercel.com/docs/functions",
        scope: "Request-driven functions and runtime limits",
      },
    ],
  }),
  entry({
    id: "github-pages",
    slug: "github-pages",
    name: "GitHub Pages",
    category: "static-hosting",
    additionalCategories: [],
    tags: ["Deployment", "Web"],
    website: "https://pages.github.com/",
    docs: "https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages",
    description:
      "Static hosting for project documentation, portfolios and other sites that can be built from files in a GitHub repository.",
    details:
      "Try a documentation page for a small repository first. If the project publishes under a repository subpath, check that assets and navigation still load there before pointing users at the site.",
    sources: [
      {
        url: "https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages",
        scope: "Repository publishing, static assets, project URL and custom domains",
      },
    ],
  }),
  entry({
    id: "digitalocean-droplets",
    slug: "digitalocean-droplets",
    name: "DigitalOcean Droplets",
    category: "cloud-computing",
    additionalCategories: ["application-hosting"],
    tags: ["Deployment", "Linux"],
    website: "https://www.digitalocean.com/products/droplets",
    docs: "https://docs.digitalocean.com/products/droplets/",
    description:
      "Linux virtual machines for hosting workloads where you need to choose and manage the software installed on the server.",
    details:
      "A VM can suit a service that needs its own process manager or packages. Include backups, operating-system updates and recovery in your evaluation, not just the effort to get the first deployment running.",
    sources: [
      {
        url: "https://docs.digitalocean.com/products/droplets/",
        scope: "Linux virtual machines, images and server access",
      },
    ],
  }),
  entry({
    id: "github-actions",
    slug: "github-actions",
    name: "GitHub Actions",
    category: "ci-cd",
    additionalCategories: ["automation"],
    tags: ["Deployment", "Git", "Testing"],
    website: "https://github.com/features/actions",
    docs: "https://docs.github.com/en/actions/get-started/understand-github-actions",
    description:
      "Repository workflows that run builds, tests or deployment jobs in response to GitHub events and scheduled triggers.",
    details:
      "Start with a pull request check for a command developers already run locally. Keep the job that needs deployment credentials separate from jobs that build and test incoming changes.",
    sources: [
      {
        url: "https://docs.github.com/en/actions/get-started/understand-github-actions",
        scope: "Workflow triggers, runners, jobs and deployment",
      },
    ],
  }),
  entry({
    id: "docker",
    slug: "docker",
    name: "Docker",
    category: "containers",
    additionalCategories: ["developer-tools"],
    tags: ["Deployment", "Linux"],
    website: "https://www.docker.com/",
    docs: "https://docs.docker.com/learn/content/what-is-a-container/",
    description:
      "Tools for packaging applications as images and running services in isolated containers with a repeatable runtime.",
    details:
      "Use the same image to run a new instance on more than one machine. Treat database files and other state separately from the image so replacing the container does not accidentally discard important data.",
    sources: [
      {
        url: "https://docs.docker.com/learn/content/what-is-a-container/",
        scope: "Images, process isolation, registries and persistent data",
      },
    ],
    featured: true,
  }),
  entry({
    id: "playwright",
    slug: "playwright",
    name: "Playwright",
    category: "testing",
    additionalCategories: ["developer-tools"],
    tags: ["Web", "Testing"],
    website: "https://playwright.dev/",
    docs: "https://playwright.dev/docs/intro",
    description:
      "End-to-end browser testing across Chromium, Firefox and WebKit, with tools for debugging failing application flows.",
    details:
      "Start with a journey that crosses a page boundary, such as opening a saved item from search results. Use roles and visible labels for the steps, and inspect a trace when a CI-only failure is hard to reproduce.",
    sources: [
      {
        url: "https://playwright.dev/docs/intro",
        scope: "Browser coverage, end-to-end testing and trace tooling",
      },
    ],
    featured: true,
  }),
  entry({
    id: "opentelemetry",
    slug: "opentelemetry",
    name: "OpenTelemetry",
    category: "observability",
    additionalCategories: ["open-source"],
    tags: ["Telemetry", "APIs"],
    website: "https://opentelemetry.io/",
    docs: "https://opentelemetry.io/docs/what-is-opentelemetry/",
    description:
      "Instrumentation and collection tools for exporting application traces, metrics and logs to an observability backend.",
    details:
      "Instrument one slow or unreliable request first and look for the largest gaps in timing. OpenTelemetry creates and routes the signals; choose another system for retention and dashboards.",
    sources: [
      {
        url: "https://opentelemetry.io/docs/what-is-opentelemetry/",
        scope: "Instrumentation, collector, exports and open-source status",
      },
    ],
  }),
  entry({
    id: "amazon-s3",
    slug: "amazon-s3",
    name: "Amazon S3",
    category: "object-storage",
    additionalCategories: ["cloud-computing", "apis"],
    tags: ["Data", "APIs"],
    website: "https://aws.amazon.com/s3/",
    docs: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html",
    description:
      "AWS object storage that organizes files and metadata in buckets, with controls for access, version history and retention.",
    details:
      "Try storing and retrieving one representative object from the app. Work out who can list, read and remove it, when older versions should expire, and how you will recover a file deleted by mistake.",
    sources: [
      {
        url: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html",
        scope: "Objects, buckets, versioning, lifecycle policies and REST API",
      },
    ],
  }),
  entry({
    id: "keycloak",
    slug: "keycloak",
    name: "Keycloak",
    category: "authentication",
    additionalCategories: ["security", "self-hosted"],
    tags: ["Identity", "Web"],
    website: "https://www.keycloak.org/",
    docs: "https://www.keycloak.org/documentation",
    description:
      "An identity server with centrally managed authorization for teams that want to operate sign-in infrastructure themselves.",
    details:
      "Try the service with two applications that need the same identity system. Give each application its own access rules, then test the difference between signing in successfully and being allowed to open a protected page.",
    sources: [
      {
        url: "https://www.keycloak.org/documentation",
        scope: "Server installation, application security and authorization services",
      },
    ],
  }),
  entry({
    id: "lets-encrypt",
    slug: "lets-encrypt",
    name: "Let’s Encrypt",
    category: "security",
    additionalCategories: ["dns-networking"],
    tags: ["Infrastructure", "Web"],
    website: "https://letsencrypt.org/",
    docs: "https://letsencrypt.org/how-it-works/",
    description:
      "A certificate authority that lets web services obtain and renew browser-trusted TLS certificates through an ACME client.",
    details:
      "Choose a domain-control challenge that fits your deployment. DNS validation and HTTP validation have different setup needs; verify that renewal will keep working after a DNS or web server change.",
    sources: [
      {
        url: "https://letsencrypt.org/how-it-works/",
        scope: "ACME automation, certificate issuance, renewal and domain validation",
      },
    ],
  }),
  entry({
    id: "cloudflare-dns",
    slug: "cloudflare-dns",
    name: "Cloudflare DNS",
    category: "dns-networking",
    additionalCategories: [],
    tags: ["Infrastructure", "Web"],
    website: "https://www.cloudflare.com/products/dns/",
    docs: "https://developers.cloudflare.com/dns/",
    description:
      "An authoritative DNS service for managing domain records, nameservers, DNSSEC and CNAME records at the zone apex.",
    details:
      "Start by inventorying the records on the current provider. Verify the new records before switching nameservers, including the records for mail and domain validation that are easy to miss when you only test the website.",
    sources: [
      {
        url: "https://developers.cloudflare.com/dns/",
        scope: "Authoritative DNS, nameservers, DNSSEC and CNAME flattening",
      },
    ],
  }),
  entry({
    id: "resend",
    slug: "resend",
    name: "Resend",
    category: "email",
    additionalCategories: ["apis"],
    tags: ["APIs", "Web"],
    website: "https://resend.com/",
    docs: "https://resend.com/docs/introduction",
    description:
      "An email service with an API for transactional messages and webhooks that can report delivery events back to your application.",
    details:
      "Test one event-driven email such as a receipt. Confirm the sending domain first, and decide which delivery events should update the application or be visible to support.",
    sources: [
      {
        url: "https://resend.com/docs/introduction",
        scope: "Email API, transactional sending, domain verification and webhooks",
      },
    ],
  }),
  entry({
    id: "plausible",
    slug: "plausible",
    name: "Plausible Analytics",
    category: "analytics",
    additionalCategories: [],
    tags: ["Telemetry", "Web"],
    website: "https://plausible.io/",
    docs: "https://plausible.io/docs/metrics-definitions",
    description:
      "A website analytics dashboard for exploring page traffic, referral sources and conversions from goals you define.",
    details:
      "Pick a question such as which landing pages lead to a signup. Review how the dashboard defines a session and a conversion before you compare its figures with a different reporting tool.",
    sources: [
      {
        url: "https://plausible.io/docs/metrics-definitions",
        scope: "Traffic, attribution and goal metrics",
      },
    ],
  }),
  entry({
    id: "penpot",
    slug: "penpot",
    name: "Penpot",
    category: "design",
    additionalCategories: ["open-source"],
    tags: ["Design", "Web"],
    website: "https://penpot.app/",
    docs: "https://help.penpot.app/user-guide/",
    description:
      "A design workspace for building reusable interface components, assembling prototypes and inspecting designs before implementation.",
    details:
      "Prototype a couple of states for one component and hand it to a developer. Check whether they can identify the variants and spacing without a second set of notes.",
    sources: [
      {
        url: "https://help.penpot.app/user-guide/",
        scope: "Components, variants, design inspection, prototypes and open-source status",
      },
    ],
  }),
  entry({
    id: "mdn-learn",
    slug: "mdn-learn",
    name: "MDN Learn Web Development",
    category: "learning",
    additionalCategories: [],
    tags: ["Web", "Design"],
    website: "https://developer.mozilla.org/en-US/docs/Learn_web_development",
    docs: "https://developer.mozilla.org/en-US/docs/Learn_web_development",
    description:
      "A structured collection of front-end tutorials and exercises for practicing HTML, CSS and JavaScript in small steps.",
    details:
      "If you already know some web fundamentals, use the skills checks to find a gap rather than reading every module from the beginning. Follow a focused lesson with a challenge that combines several concepts.",
    sources: [
      {
        url: "https://developer.mozilla.org/en-US/docs/Learn_web_development",
        scope: "Front-end curriculum, skills checks and project challenges",
      },
    ],
  }),
  entry({
    id: "n8n",
    slug: "n8n",
    name: "n8n",
    category: "automation",
    additionalCategories: ["self-hosted"],
    tags: ["APIs", "Deployment"],
    website: "https://n8n.io/",
    docs: "https://docs.n8n.io/",
    description:
      "A workflow-building tool for connecting services and transforming data, with hosted and self-managed deployment options.",
    details:
      "Start with a repetitive job that moves data between two services. Test it on sample input and define how an operator will notice and retry a failed run before you make it part of daily work.",
    sources: [
      {
        url: "https://docs.n8n.io/",
        scope: "Workflow building, data transformation, execution and hosting options",
      },
    ],
  }),
  entry({
    id: "linear",
    slug: "linear",
    name: "Linear",
    category: "project-management",
    additionalCategories: ["productivity"],
    tags: ["Planning", "Workflow"],
    website: "https://linear.app/",
    docs: "https://linear.app/docs/creating-issues",
    description:
      "An issue tracker for engineering teams that need to organize bugs, project tasks and recurring work by team and status.",
    details:
      "Pilot the tracker with one team and a small set of statuses. Compare how easily people can find incoming work, distinguish bugs from project tasks, and decide what needs attention next.",
    sources: [
      {
        url: "https://linear.app/docs/creating-issues",
        scope: "Team issues, status, templates and recurring work",
      },
    ],
  }),
  entry({
    id: "git",
    slug: "git",
    name: "Git",
    category: "developer-tools",
    additionalCategories: ["productivity", "open-source"],
    tags: ["Git", "Workflow"],
    website: "https://git-scm.com/",
    docs: "https://git-scm.com/docs",
    description:
      "Version control for recording changes to a project, inspecting its history and collaborating through hosting or editor integrations.",
    details:
      "Use small commits that explain why a change was made. Before adopting extra tooling, practice using history and diffs to understand the parts of a project that changed between two releases.",
    sources: [
      {
        url: "https://git-scm.com/about",
        scope: "Repository history, editor integrations, hosting and open-source status",
      },
    ],
  }),
  entry({
    id: "ollama",
    slug: "ollama",
    name: "Ollama",
    category: "ai-models",
    additionalCategories: ["apis", "self-hosted"],
    tags: ["AI", "APIs"],
    website: "https://ollama.com/",
    docs: "https://docs.ollama.com/",
    description:
      "A way to try language and embedding models on your machine and call them from an application through a model API.",
    details:
      "Pick a model that fits the development machine and test it with the same inputs you plan to use in the app. Measure response times and review each model’s own terms before choosing one to distribute.",
    sources: [
      {
        url: "https://docs.ollama.com/",
        scope: "Local models, embeddings, model library and APIs",
      },
    ],
  }),
  entry({
    id: "github-copilot",
    slug: "github-copilot",
    name: "GitHub Copilot",
    category: "ai-coding-assistants",
    additionalCategories: ["productivity"],
    tags: ["AI", "Git"],
    website: "https://github.com/features/copilot",
    docs: "https://docs.github.com/en/copilot/get-started/about-github-copilot",
    description:
      "An AI coding assistant that can suggest code, answer questions about a repository and help review changes in a GitHub workflow.",
    details:
      "Try it on a small function with an existing test and compare suggestions with the surrounding code. Review the diff yourself and check your organization’s data policy before enabling integrations on work projects.",
    sources: [
      {
        url: "https://docs.github.com/en/copilot/get-started/about-github-copilot",
        scope: "Code suggestions, repository context and review features",
      },
    ],
  }),
  entry({
    id: "everything-mcp",
    slug: "everything-mcp",
    name: "Everything MCP Server",
    category: "mcp-servers",
    additionalCategories: ["testing", "learning"],
    tags: ["AI", "Testing"],
    website: "https://github.com/modelcontextprotocol/servers/tree/main/src/everything",
    docs: "https://github.com/modelcontextprotocol/servers/tree/main/src/everything#readme",
    description:
      "An official MCP reference server for checking how clients present tools, prompts and resources against demonstration data.",
    details:
      "Use it while developing an MCP client, not as a service for real user data. Check whether your client can distinguish a tool call from a resource lookup and display each result in a useful way.",
    sources: [
      {
        url: "https://github.com/modelcontextprotocol/servers/tree/main/src/everything#readme",
        scope: "Reference server purpose and supported protocol features",
      },
    ],
  }),
];
