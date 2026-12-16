# Tomato

An online food ordering system with separate logins for customers, delivery agents and admins.

Built with React, Express and PostgreSQL. See [PLAN.md](PLAN.md) for the roadmap. Days 1 to 9 are done: setup, login for all three roles, browsing with search and filters, ordering with a cart, coupons and checkout, order management for admins, and deliveries for agents. An order can go from placed to delivered, with live tracking and star ratings. Admins have a sales dashboard and can manage restaurants, menus, photos, agents, customers and coupons.

Photos uploaded by the admin are saved in `server/uploads`, which is not part of the repository. Back it up together with the database. Online payment is a demo; no money moves.

## Run it

You need Node.js 22.13 or newer and a running PostgreSQL server.

1. Install packages: `npm install`
2. Copy `.env.example` to `.env`. Enter your PostgreSQL password and choose an admin password. Keep the quotes if a password contains `#` or spaces.
3. Start the app: `npm run dev`
4. Open http://localhost:5000

The first start creates the `tomato` database, its tables and sample restaurants. Existing data is kept on later starts.

## Logging in

Everyone logs in at `/login` and is taken to their own home page.

| Role | How to get an account |
|---|---|
| Customer | Sign up at `/signup` |
| Delivery agent | Apply at `/signup/agent`, then wait for an admin to approve it |
| Admin | Created on first start from `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`. Changing them later does not change the account. |

One browser holds one login at a time. To use several roles at once, open separate browser profiles.

## Tests

Run `npm test`. It creates a temporary database and removes it afterwards. New test files must import `server/test-app.js` before any other server file; it stops the run if the tests are connected to any other database.

Photos are from [Unsplash](https://unsplash.com/license). The restaurants are fictional.
