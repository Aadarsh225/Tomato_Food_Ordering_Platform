# Tomato

An online food ordering system with separate logins for customers, delivery agents and admins.

Built with React, Express and PostgreSQL. See [PLAN.md](PLAN.md) for the roadmap. Day 1 (setup, database and sample data) is done.

## Run it

You need Node.js 22.13 or newer and a running PostgreSQL server.

1. Install packages: `npm install`
2. Copy `.env.example` to `.env` and enter your PostgreSQL password. Keep the quotes if it contains `#` or spaces.
3. Start the app: `npm run dev`
4. Open http://localhost:5000

The first start creates the `tomato` database, its tables and sample restaurants. Existing data is kept on later starts.

Photos are from [Unsplash](https://unsplash.com/license). The restaurants are fictional.
