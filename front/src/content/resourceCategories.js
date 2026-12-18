// The slug is part of the public URL. Keep it stable when changing a category's title.
export const resourceCategories = [
  [
    "ai-models",
    "AI and Large Language Models",
    "Compare where a model runs: local inference can keep input on your machine, while a hosted endpoint shifts hardware and scaling decisions to the provider.",
  ],
  [
    "ai-coding-assistants",
    "AI Coding Assistants",
    "Try assistants on a small change with a clear test case. Compare how much context each one needs and how easily you can review and undo its edits.",
  ],
  [
    "mcp-servers",
    "MCP Servers",
    "Start with a reference server to learn how clients discover tools, prompts and resources. Before connecting real accounts, check what the server can read or change.",
  ],
  [
    "application-hosting",
    "Application Hosting",
    "Start with what needs to run after you deploy: static files, request handlers, or an always-on process. That distinction narrows the hosting choices quickly.",
  ],
  [
    "static-hosting",
    "Static Website Hosting",
    "Pick a host for sites that can be built ahead of time. Compare preview URLs, custom domains, redirects and how each host deals with missing pages.",
  ],
  [
    "databases",
    "Databases",
    "Choose a database around the queries and constraints your app actually needs. For PostgreSQL, compare running the engine yourself with using a managed platform.",
  ],
  [
    "authentication",
    "Authentication and Authorization",
    "Separate signing users in from deciding what they can access. Compare how each tool handles application roles, sessions, and ownership of account data.",
  ],
  [
    "cloud-computing",
    "Cloud Computing",
    "Consider virtual machines when you need control of the operating system. Plan who will patch the server, back it up, and restore it before moving workloads.",
  ],
  [
    "serverless",
    "Serverless Computing",
    "Request-driven functions can be a good fit for webhooks and small API endpoints. Check runtime limits and data locality before moving persistent workers to them.",
  ],
  [
    "ci-cd",
    "CI/CD",
    "Begin with a pipeline that runs one reliable check on every pull request. Decide which jobs need secrets and which can run safely on untrusted contributions.",
  ],
  [
    "developer-tools",
    "Developer Tools",
    "Favor tools that make a project reproducible on someone else’s machine. An editor setup, version control workflow, and repeatable runtime are a useful baseline.",
  ],
  [
    "apis",
    "APIs",
    "Before integrating an API, inspect its authentication, examples and error behavior. Pick one request your app needs and try it before committing to a client library.",
  ],
  [
    "object-storage",
    "Object Storage",
    "Use object storage for files your app retrieves by key, not as a substitute for relational data. Compare access controls, versioning, retention and retrieval patterns.",
  ],
  [
    "observability",
    "Monitoring and Observability",
    "Start with one user-facing operation and follow it through your service. Decide separately how to collect signals and where to store and explore them.",
  ],
  [
    "security",
    "Security",
    "Start with the basics you will have to operate: HTTPS and access control. Verify that certificate renewals and account recovery work before you need them.",
  ],
  [
    "testing",
    "Testing",
    "Use browser tests for flows where navigation and user interaction matter. Cover a few critical journeys rather than moving every assertion into a slow end-to-end suite.",
  ],
  [
    "email",
    "Email Services",
    "Separate event-driven messages from bulk mail. Before launching, confirm domain verification and decide what your app will do with bounces and delivery events.",
  ],
  [
    "dns-networking",
    "DNS and Networking",
    "Inventory existing DNS records before switching nameservers. Preserve email and validation records as well as the ones that route traffic to the application.",
  ],
  [
    "analytics",
    "Analytics",
    "Define the question you want to answer before collecting data. Check how a tool counts visits and pageviews, and review privacy requirements for your own site.",
  ],
  [
    "design",
    "Design Tools",
    "Test a handoff, not just a mockup. See whether developers can inspect spacing, reuse components and trace a prototype back to its design system.",
  ],
  [
    "learning",
    "Learning and Education",
    "Work through a guided exercise and then build a small variation without the tutorial. Use reference docs to check the concepts that did not carry over.",
  ],
  [
    "open-source",
    "Open Source Software",
    "Read the project’s own license and contribution guidance before adopting or redistributing software. A public repository alone does not tell you what reuse is allowed.",
  ],
  [
    "self-hosted",
    "Self-Hosted Software",
    "Compare what you gain in deployment control with what you take on in backups, upgrades and recovery. Rehearse a restore before trusting the service with real data.",
  ],
  [
    "automation",
    "Workflow Automation",
    "Map the trigger, data and failure path before automating a process. Test retries with duplicate input so a second attempt does not repeat a side effect.",
  ],
  [
    "project-management",
    "Project Management",
    "Try tracking one project from incoming request to delivery. Choose a workflow that makes ownership and the next action visible without duplicating work in multiple tools.",
  ],
  [
    "productivity",
    "Developer Productivity",
    "Look for recurring tasks you can simplify without hiding important decisions. A repeatable debug or review routine usually helps more than another isolated shortcut.",
  ],
  [
    "vector-databases",
    "Vector Databases",
    "Evaluate similarity search with representative queries. Start with a baseline for result quality, then compare index speed, filtering, and the cost of another service.",
  ],
  [
    "containers",
    "Containers and Orchestration",
    "Separate packaging from scheduling. First make a reproducible image and local service setup, then decide whether your deployment needs a cluster at all.",
  ],
].map(([slug, name, description]) => ({ slug, name, description }));
