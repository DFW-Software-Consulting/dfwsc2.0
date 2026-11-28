# DFWSC frontend

React 18, React Router 7, Vite, and Tailwind CSS application for the DFWSC marketing site, admin dashboard, Stripe onboarding, and payment status flows.

## Documentation

- [Project documentation index](../docs/README.md)
- [Development setup](../docs/DEVELOPMENT.md)
- [Frontend architecture](../docs/FRONTEND.md)
- [Styles and design system](../docs/STYLES.md)
- [System architecture](../docs/ARCHITECTURE.md)

## Commands

From the repository root:

```sh
npm ci --prefix front
npm run dev:frontend
npm run build:frontend
npm run test:front
```

The preferred complete environment is:

```sh
make up-build
```

Development frontend: <http://localhost:5173>

The production build prerenders indexable public routes, writes private routes to an SPA shell, and verifies required output files. See [docs/FRONTEND.md](../docs/FRONTEND.md) for routing, hydration, SEO, and nginx behavior.
