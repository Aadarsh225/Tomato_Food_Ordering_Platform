# Tomato: build plan

Tomato is an online food ordering system with three logins: customer, delivery agent and admin.

All ten days are complete. See the [README](README.md) to run the app.

**Stack:** React (Vite), Node.js with Express, PostgreSQL, Socket.IO for live updates.

## How an order moves

Placed → Confirmed → Preparing → Ready → Picked up → Delivered

- The admin confirms the order and moves it through the kitchen stages.
- Once confirmed, the order is offered to online agents who are free. The first to accept gets it.
- If an agent rejects, the order stays open to the others. The admin can also offer it to one chosen agent.
- The agent completes delivery by entering the 4-digit code shown to the customer.
- The customer can cancel until the order is confirmed. The admin can cancel until it is delivered.

## Day-by-day plan

| Day | Work | Done when |
|---|---|---|
| 1 | Project setup, `tomato` database, tables, sample restaurants and menus | One command starts the app and creates the data |
| 2 | Sign-up, login, logout, and separate access for each role | Each role reaches only its own pages |
| 3 | Customer home page, search, filters, restaurant menus | A visitor can find a dish and open its restaurant |
| 4 | Cart, coupons, addresses, checkout, placing an order | An order is saved with totals calculated on the server |
| 5 | Admin order management and agent assignment | The admin can take an order from Placed to Ready |
| 6 | Agent app: online/offline, accept/reject, pickup, code-based delivery, earnings | An order can be delivered from start to finish |
| 7 | Live updates and customer order tracking, cancellation, ratings | Status changes appear without refreshing |
| 8 | Admin dashboard; management of restaurants, menus, agents, customers and coupons | The admin can run the app without touching the database |
| 9 | Mobile layout, empty and error states, security checks, automated tests | Tests pass and all three roles work on a phone-sized screen |
| 10 | README, final walkthrough, push to GitHub | A new person can run it from the README |

## Not included

- Real payments: "pay online" is simulated. Cash on delivery works as a normal order.
- GPS map tracking: tracking shows order stages, not a moving location.
- SMS or email notifications.
- A separate restaurant-owner login: the admin handles restaurants.
