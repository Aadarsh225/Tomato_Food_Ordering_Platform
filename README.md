# Tomato

Tomato is an online food ordering system with four logins. Customers order food, restaurants cook it, delivery agents deliver it, and admins run everything.

![Home page with search, filters and restaurant cards](docs/home.png)

## What it does

**Customers**
- Browse from the home page by kind of food, offers, top rated places and past orders
- Search by restaurant, cuisine, area or dish, with suggestions while typing, recent searches and popular dishes, and filter by veg, open now or cuisine
- Turn on Veg mode to hide non-veg dishes, and places without a veg dish, everywhere in the app
- See restaurants on a map, how far away each one is, and the nearest first
- Put a pin on the map for each saved address, with directions such as a landmark or floor
- Ask the agent to leave the food at the door, not ring the bell or not call, and send food to someone else
- Keep favourite restaurants, choose sizes and add-ons, and order a past meal again
- Get food as soon as possible or at a chosen time in the next three days, and tip the delivery agent
- See when a closed restaurant opens, and book a delivery from it for later
- Order with a cart, coupons, saved addresses, and cash on delivery or online payment with Razorpay
- Join Tomato Gold for free delivery and extra discounts, pay from a wallet, and earn credit by inviting friends
- Get help with an order: say what was missing or wrong, add photos, and talk to support
- Print an invoice, and reset a forgotten password by email
- Watch the delivery agent move on a map, with an updating arrival time
- Chat with the delivery agent, and get a note when the order moves on
- Jump to a part of the menu or search inside it, and see how each dish is rated
- Follow the order live, cancel it before it is confirmed, and rate the food, each dish and the delivery, with photos

**Everyone**
- Switch between light and dark mode. It follows the device until a choice is made
- Install Tomato on a phone or computer and open it like an app

**Restaurants**
- Accept an order with a cooking time, ask for more minutes, or reject it with a reason
- Get a note for each new order
- Mark food as ready, see which agent will collect it, and call them
- Edit the menu with sizes and add-ons, mark dishes sold out, set opening hours, and stop or start taking orders
- Reply to reviews, and see today's sales and past orders

**Delivery agents**
- Go online, set where they are waiting, and get the nearest orders first with a countdown to accept
- Share a live location during a delivery, or run a demo ride to try tracking on one computer
- Complete a delivery with the 4-digit code the customer gives them, or leave a paid order at the door when asked
- See the delivery instructions and directions, and call the person getting the food
- Follow turn-by-turn directions to the restaurant and then the customer, or open them in Google Maps
- Call or message the customer, and get a note about offers, messages and food that is ready
- See earnings by day and week, cash collected, ratings and past deliveries

**Admins**
- Give a restaurant its own login, or handle its orders for it
- Confirm, prepare and cancel orders. Each one is offered to the nearest free agent automatically, or to an agent the admin chooses
- See sales, top restaurants and top dishes
- Create coupons for every restaurant or just one
- Set each restaurant's hours and packaging charge, and turn on a rain fee in bad weather
- Answer help requests and refund a customer's wallet
- Hide a review that should not be public
- Manage restaurants, menus, photos, agents and customers

| Order tracking | Delivery agent |
|---|---|
| ![Order tracking with each stage and the delivery code](docs/tracking.png) | <img src="docs/agent.png" alt="Delivery agent page with orders to accept or reject" width="260"> |

| Directions to the customer | Agent earnings |
|---|---|
| <img src="docs/directions.png" alt="Delivery screen with the next turn, a map and a call button" width="260"> | <img src="docs/earnings.png" alt="Weekly earnings with a chart and a list for each day" width="260"> |

| Admin orders | Admin dashboard |
|---|---|
| ![Admin order list with actions for each order](docs/admin-orders.png) | ![Dashboard with totals and a daily sales chart](docs/dashboard.png) |

![Restaurant screen with new, cooking and ready orders](docs/kitchen.png)

![Choosing a size and add-ons for a pizza](docs/choices.png)

![Map of restaurants around the customer](docs/map.png)

![Live map of a delivery agent on the road to the customer](docs/live-map.png)

The screenshots show sample data.

## Run it

You need [Node.js](https://nodejs.org) 22.13 or newer and a running [PostgreSQL](https://www.postgresql.org/download/) server.

1. Download the project and install its packages:

   ```
   git clone https://github.com/Aadarsh225/Tomato_Food_Ordering_Platform.git
   cd Tomato_Food_Ordering_Platform
   npm install
   ```

2. Make a copy of `.env.example` named `.env`. In it, set `PGPASSWORD` to your PostgreSQL password and choose an `ADMIN_PASSWORD` of at least 8 characters. Keep the quotes around both.

3. Start the app:

   ```
   npm run dev
   ```

4. Open http://localhost:5000

The first start creates the `tomato` database, its tables, the admin account and eight sample restaurants. Later starts keep your data.

## Online payment and email

The app works without these. Paying online then opens a demo payment page, where you can try a payment that works or one that fails. No money moves and no card details are asked for. Also, passwords cannot be reset by email. Add the details to `.env`, then restart.

- **Razorpay:** create a free account at [razorpay.com](https://razorpay.com) and switch its dashboard to **Test Mode**. Generate an API key and copy its two parts into `RAZORPAY_KEY_ID` (it starts with `rzp_test_`) and `RAZORPAY_KEY_SECRET`. Razorpay's documentation lists [test cards and UPI IDs](https://razorpay.com/docs/payments/payments/test-card-details/).
- **Email:** for Gmail, turn on 2-Step Verification, then create an [app password](https://myaccount.google.com/apppasswords). Put the address in `EMAIL_USER` and the app password in `EMAIL_PASSWORD`. For another mail service, also set `EMAIL_HOST` and `EMAIL_PORT`.
- **Address:** links in emails lead to `http://localhost:5000` unless `APP_URL` is set.

## Log in

Everyone logs in on the same page and is taken to their own area.

| Role | How to get an account |
|---|---|
| Customer | Choose **Sign up** |
| Delivery agent | Choose **Log in**, then **Apply as a delivery agent**. An admin has to approve the application. |
| Restaurant | An admin opens **Restaurants**, chooses one, and chooses **Create login**. The restaurant can change its password under **Account**. |
| Admin | Use `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env`. They are used only to create the account, so changing them later has no effect. |

## Try a full order

A browser holds one login at a time, so use three: for example a normal window, a private window and a second browser.

1. **Agent:** apply for an account.
2. **Admin:** open **Agents** and approve the application.
3. **Agent:** choose **Go online**, then **Set my location**.
4. **Customer:** sign up, add a dish to the cart and place the order.
5. **Admin:** open **Orders** and choose **Confirm order**.
6. **Agent:** accept the order within 45 seconds. With more than one agent online, the nearest is asked first, and after that the next nearest.
7. **Admin:** choose **Start preparing**, then **Mark as ready**.
8. **Agent:** choose **I have picked it up**, then **Demo ride to the customer**. The customer's map shows the agent moving.
9. **Agent:** enter the delivery code shown on the customer's order page.
10. **Customer:** rate the order.

Each step appears on the other screens without refreshing.

To try the restaurant's side, create a login for it first. It then does steps 5 and 7: it chooses **Accept**, and later **Food is ready**. The admin can still do these steps if the restaurant needs help.

## If it does not start

| Message | What to do |
|---|---|
| PostgreSQL is not running | Start the PostgreSQL service, and check `PGHOST` and `PGPORT` |
| PostgreSQL refused the login | Check `PGUSER` and `PGPASSWORD` |
| Port 5000 is already in use | Change `PORT` in `.env` |
| No admin account yet | Set `ADMIN_EMAIL` and an `ADMIN_PASSWORD` of 8 or more characters, then restart |

## For developers

**Built with** React, Vite, Express, PostgreSQL and Socket.IO.

| Path | Contents |
|---|---|
| `client/src/pages` | One file per screen |
| `client/src` | Shared components, login, cart and live updates |
| `server` | API routes, pricing rules, database tables and tests |

| Command | What it does |
|---|---|
| `npm run dev` | Runs the app and reloads pages as you edit. Restart it after changing server code. |
| `npm test` | Runs the server tests on a temporary database, which is then deleted |
| `npm run build`, then `npm start` | Builds the pages and runs the production version |

- **Bill:** besides food, delivery, tax and tip, a bill can have a packaging charge set for each restaurant, a ₹5 platform fee, a ₹20 fee on orders under ₹149, a ₹15 late night fee from 11 pm to 5 am, and a ₹20 rain fee that the admin turns on. The late night and rain fees go to the delivery agent like a tip, and only apply to deliveries now. Set `LATE_NIGHT_FEE=0` in `.env` to turn the late night fee off. Fees are not taxed.
- **Opening hours:** in India time, in `server/schedule.js`. Outside its hours a restaurant takes only orders booked for later, and its own switch still stops all orders. Restaurants added before Day 24 are open all day until their hours are set.
- **Fees:** delivery charges, agent pay and tax are at the top of `server/pricing.js`. Up to 3 km, delivery costs ₹35 and the agent earns ₹40. Each further kilometre adds ₹6 to both. Delivery is free to the customer from ₹499, and the agent is still paid.
- **Payments:** `server/payments.js` creates, checks and refunds Razorpay payments. Without keys, `client/src/DemoPay.jsx` stands in for Razorpay's window. An order stays hidden from the restaurant until it is paid, and is cancelled after 15 minutes without a payment. Razorpay receives the amount, the order number, and the customer's name, email and phone number.
- **Wallet and Gold:** `server/wallet.js` keeps a list of money in and out; the balance is its sum. Gold's price and benefits are `GOLD` in `server/pricing.js`. A cancelled order's wallet and demo payments go back to the wallet, and Razorpay payments go back to the bank. An order's `total` is what is left to pay after the wallet.
- **Help requests:** `server/support.js`. Customers can ask for 7 days after an order. Each delivered order can be refunded once, up to what it cost without the tip. Sales figures do not subtract these refunds.
- **Notifications:** `server/notify.js` decides who is told what. Orders for a restaurant without a login go to the admins. They reach only open Tomato tabs.
- **Chat:** only the customer and their current agent can read it, and it closes when the order ends. The messages stay in the `messages` table.
- **Tips:** the whole tip goes to the agent and counts in their earnings. It is not taxed, discounted or counted as sales.
- **Booked orders:** delivery times and notice are in `server/schedule.js`. A booked order can be started once the restaurant's usual delivery time is all that is left.
- **Offers:** `server/dispatch.js` decides who is asked. `OFFER_SECONDS` is the time to answer. Once every free agent has been asked, the order opens to all online agents.
- **Tests:** a new test file must import `server/test-app.js` before any other server file. It stops the run if the tests are connected to a database other than their own.
- **Photos:** uploads are saved in `server/uploads`, which Git ignores. Back up that folder together with the database.
- **Maps:** the street map comes from [OpenStreetMap](https://www.openstreetmap.org/copyright) and needs an internet connection, but no account or key. Its free map server suits small projects; a busy site needs a paid map provider.
- **Location:** browsers share a device's location only with `localhost` and HTTPS sites, so agents on phones need the app to be hosted with HTTPS.
- **Restaurant access:** a restaurant sees only its own orders and menu. It sees the customer's first name, never their phone number or address.
- **Privacy:** during a delivery, the agent's position goes only to admins and the customer of that order, and is erased when the delivery ends. While waiting for orders, only admins can see where an online agent is. That is their chosen place or their last delivery address, and it is erased when they go offline.
- **Roads:** the server asks the public [OSRM](https://project-osrm.org) service for the road between the restaurant and the customer. For directions, it also sends where the agent is. Positions are rounded to about 10 metres, and nothing else about the order is sent. Set `ROUTING_URL` in `.env` to use your own service, or leave it empty to turn this off. Maps then show a straight line, and agents use Google Maps for directions. The public service is for light use only.
- **Delivery instructions:** the choices are `INSTRUCTIONS` in `server/orders.js` and `client/src/Bits.jsx`. Leaving food at the door is only for paid orders, and the agent then completes the delivery without the code. For an order for someone else, the agent sees and calls that person; chat stays with the customer, who shares the code.
- **Table bookings:** `server/bookings.js`. Customers ask for a half-hour time between 11 am and 10:30 pm, within the restaurant's hours, from an hour ahead up to a week (`tableSlots` in `server/schedule.js`). The restaurant confirms or declines it, and the customer shows the 6-digit code on arrival. Tomato does not track how many tables a restaurant has; the restaurant decides.
- **Collections:** `COLLECTIONS` in `client/src/pages/Collections.jsx`. Each is a rule on restaurant details, such as open at 11:30 pm or ₹400 or less for two, so restaurants join and leave them on their own. There is no admin screen for them.
- **Foodie profiles:** `server/foodies.js`. A customer's profile shows their first name, a level from their number of reviews, and reviews that are not hidden. Customers can hide it from the profile page; their reviews then stay on restaurant pages without a link.
- **Restaurant tabs:** Overview, Menu, Reviews and Photos, chosen with `?tab=` in the address. A dish ordered 10 or more times in the last 30 days gets a badge. Similar restaurants share the most cuisines, then the closest price for two. "Get directions" opens Google Maps with the restaurant's pin.
- **Food Rescue:** `server/rescue.js`. When an admin cancels an order that is being prepared or is ready, customers with a saved address within 3 km of the restaurant can claim it for 10 minutes at half the food price, with delivery and tax included, paid in cash. The kitchen carries on from where it was. Customers cannot cancel after the restaurant confirms, so only admin cancellations start a rescue.
- **Gift cards:** in `server/wallet-routes.js`. ₹250 to ₹5,000, paid from the wallet or with the demo payment, like Gold. The code is emailed when email is set up, and the sender can always see it. Redeeming adds it to the wallet once, within the ₹10,000 wallet limit; 10 wrong codes lock redeeming for 15 minutes. Cards do not expire and cannot be taken back.
- **Restaurant partners:** `server/partners.js`. Owners apply at `/partner` with the same details as the admin's restaurant form, plus their login. An approved restaurant starts closed with no menu, and the owner logs in with the password they chose; the stored password is cleared once an application is answered. Applying and its photo uploads are limited per IP address because anyone can use them.
- **Payouts:** `GET /api/kitchen/payouts`, 8 weeks from Monday to Sunday. The commission is `COMMISSION_PERCENT` in `server/pricing.js`, taken from food sales only. Nothing is actually paid out; the statement only works out the amounts.
- **Notification inbox:** `server/inbox.js`. Every note `notifyUser` sends is also saved, except chat messages, and shows under the bell in the top bar. Only the latest 100 per person are kept; opening the bell marks them read.
- **Tips after delivery:** `POST /api/orders/:id/tip`, ₹10 to `MAX_TIP` (₹500), once per order, up to 7 days after delivery. It goes into the agent's earnings and is kept apart from the order total, so sales and refunds do not change. When Razorpay is set up, tips can only be paid from the wallet for now.
- **Restaurant deals:** `server/deals.js`. A restaurant sets one deal on its Menu page: a percent off with a limit, a flat amount off, or a free dish, each above a minimum order. It is taken off before any coupon and Gold, with no code, and comes off the restaurant's weekly payout. A free dish has to be in the cart, one of it is free at its plain price, and the rest of the food has to reach the minimum.
- **Complete your meal:** `GET /api/restaurants/:id/suggestions`. Up to 4 popular dishes from menu sections not yet in the cart. Dishes with sizes are left out, so each can be added with one tap.
- **Order bar:** `GET /api/orders/active`. While an order is on its way, a bar at the bottom of every customer page shows its status and arrival time, and links to tracking. It updates live and is hidden on that order's own page.
- **Busy kitchens:** on its Orders page, a restaurant can add 10 or 20 minutes to its delivery time for an hour, or pause new orders for 30 minutes. Both end on their own. While paused, customers see "Busy right now" and can still book a delivery for later.
- **Paying the bill when dining out:** `server/dining-bills.js`. On a restaurant's page, **Pay bill** takes the bill amount (₹100 to ₹20,000) and takes off `DINING`: 10% up to ₹300, plus 10% more up to ₹200 for Gold members. It is paid from the wallet or with the demo payment, only while the restaurant is open, and a repeated click is not charged twice. The receipt is shown to the staff; the restaurant sees every bill under **Dining bills** and is told when one is paid. The bill less the 10% counts in the restaurant's payout, with the same commission; Gold's extra is Tomato's.
- **Agent goals and rush-hour pay:** `server/incentives.js`. A delivery finished from 12 to 3 pm or 7 to 10 pm (India time) pays ₹15 more; set `PEAK_PAY=0` in `.env` to turn it off. Daily goals pay ₹50 at 5 deliveries and ₹100 more at 10, once a day each, also when an admin completes the delivery. The agent's home shows the rush and a progress bar to the next goal, and the bonuses are in their earnings. Tomato pays both; customers are not charged.
- **Reports:** `server/admin-reports.js`. On **Reports**, the admin picks up to a year of days (India time) and downloads a CSV of orders, restaurant payouts or agent earnings. Payouts are worked out as on each restaurant's own page. The orders file has names only, no phone numbers or addresses, and text that looks like a spreadsheet formula is prefixed with a quote so it is never run.
- **Home page banners:** on **Banners**, the admin adds a picture, a title, a page on Tomato to open, and the first and last day to show it. Up to 6 banners showing today appear at the top of the home page. Links must be pages on Tomato, never other sites.
- **Dish search and tags:** after a search, the **Dishes** tab lists matching dishes from every restaurant, open ones first, with chips for Healthy, Spicy, No nuts, No dairy and No gluten. Dishes can be added to the cart right there. In the menu editor, a restaurant marks a dish spicy, healthy or containing nuts, dairy or gluten, and can add calories; these show on the menu.
- **Share live tracking:** while an order is on its way, **Share live tracking** on the order page makes a link (copied, or shared through the phone's share menu). Anyone with it, such as family at home, sees the status, the map and the arrival time without logging in. It shows no names, phone numbers or address, the map stops short of the door, and the link ends when the order is delivered or cancelled.
- **Restaurant insights:** on **Insights**, a restaurant sees its food sales per day (with a table view), its top dishes, its three busiest hours, its rating against the period before, and how many of its customers had ordered before, for the last 7 or 30 days.
- **Agent cash in hand:** cash an agent collects on cash-on-delivery orders is counted on their home page. At ₹2,500 or more they are not offered cash orders (prepaid ones still come) until they press **Deposit** and pay it in (a demo deposit). The admin's **Agents** page shows each agent's cash in hand.
- **Personalised home page:** **Because you ordered Biryani** shows who serves the kind of food a customer has ordered most in the last 90 days. **Trending near you this week** lists the restaurants with the most delivered orders in the last 7 days, within 10 km of the chosen location. **New on Tomato** shows restaurants added in the last 30 days.
- **Delivery range:** each restaurant delivers up to 12 km in a straight line from its pin; the admin can set 1 to 30 km when editing it. Once a delivery location is chosen, restaurants beyond their range show **Too far to deliver**, and the cart and checkout refuse the order with the distance.
- **A dish runs out after ordering:** on a new or cooking order, the kitchen presses **Ran out** next to a dish. It is marked sold out on the menu, and the customer is asked to remove it, getting what they paid for it (its share of discounts, plus tax) back in their wallet, or to cancel the order. The kitchen cannot mark the food ready until the customer answers, and the restaurant is not paid for removed dishes.
- **Cash-on-delivery safety:** on a picked-up cash order, the agent can press **Customer refused the order**, which cancels it. After two refused cash orders, cash on delivery is turned off for that customer and checkout only offers online payment. On **Customers**, the admin sees who has cash turned off and can press **Allow cash again**.
- **Agent shift booking:** on **Shifts**, agents book lunch (12 to 3 pm), evening (3 to 7 pm) or dinner (7 to 11 pm) for today and the next 2 days, with 5 places in each. They can cancel until the shift starts. While a booked shift is on, new orders are offered to agents on it first, nearest first, and to others only when none of them is free.
- **Hygiene rating and food licence:** when editing a restaurant, admins can add its 14-digit FSSAI licence number and a hygiene rating (excellent, very good, good or needs improvement) with the day of the inspection. The restaurant page shows both. Cards show the rating when it is excellent or very good. Restaurants that sign up as partners start without them.
- **Log in with a one-time code:** customers can choose **Log in with a code sent to your phone**, enter their mobile number and type the 6-digit code. A code works once, for 5 minutes and 5 tries, and each number can ask for 5 codes an hour. The code is sent by SMS when MSG91 is set up (see below). Without it, the code can be shown on screen as a demo text message, but then anyone who knows a customer's number could log in as them, so that only works with `SMS_DEMO=1` in `.env`. Restaurant, agent and admin accounts always use email and password.
- **Group ordering:** on a restaurant page, a customer chooses **Start a group order** and shares the link. Friends log in, add dishes to their own cart from the menu, and press **Add my cart to the group**. Everyone sees who ordered what, and it updates live. The host presses **Close the group and check out**, which stops changes and puts everyone's dishes in their cart, then orders and pays as usual. Everyone is told when it is placed. A link works for one day and for up to 15 people. Prices on the group page are menu prices; delivery, taxes and offers are on the host's bill.
- **More cities:** Tomato serves Bhubaneswar, Cuttack and Puri, listed in `client/src/cities.json`, which the server reads too. A restaurant or address is in the city its map pin is in, and map pickers have **Go to** buttons for each city. The home page shows the restaurants in the city of the chosen address, or in the city picked from the **City** list when there is no address. An order can only go to an address in the restaurant's city. Delivery agents choose their city when they apply, and are offered orders only from there; agents who joined earlier work in Bhubaneswar. Admins see each agent's city and can filter restaurants by city. One sample restaurant is added in Cuttack and one in Puri, once.
- **Hindi:** guests and customers can press **हिन्दी** in the top bar (**हि** on phones) to see the top bar, home page, restaurant cards and pages, cart, checkout, bill, city names and order status in Hindi. **English** switches back, and the browser remembers the choice. Phrases are listed in `client/src/lang.jsx`; anything not listed, such as messages from the server, stays in English. Restaurant names, dishes and menus stay as the restaurants wrote them. Restaurant, agent and admin pages are in English only.
- **Payout statements:** on **Payouts**, admins pick one of the last 8 finished weeks (Monday to Sunday) and see what each restaurant is owed after commission and what each delivery agent earned, worked out the same way as the reports. After sending the money from the bank, they mark it paid with an optional reference such as a UTR number. Each week can be marked paid once, at the amount Tomato works out. The restaurant or agent is told, and the week shows as paid on their **Payouts** or **Earnings** page. Tomato does not send money itself; that needs a bank or payment company account.
- **Takeaway orders:** at checkout, customers can choose **Pick up myself** instead of **Delivery**. There is then no address, delivery fee, tip or delivery instructions, and cash means paying at the counter. The order page shows when the food will be ready, the restaurant's address with directions, and a 4-digit pickup code. The order is never offered to delivery agents. When the food is ready the customer is told, and the kitchen types the customer's code and presses **Handed over**; five wrong codes lock it, and an admin can then mark it collected.
- **On-time promise:** every delivery order shows the time it is promised by. If it arrives more than 10 minutes after that, ₹50 goes into the customer's wallet once, with a notification and a note on the order. Booked orders are promised for their booked time, and an order paid online counts from the payment. Admins can download an **On-time deliveries** report with each restaurant's and agent's deliveries, late ones and late percentage.
- **Split the group bill:** when the host places a group order, each friend's share of the amount paid is worked out from what their dishes cost, so delivery, taxes and offers are shared fairly. After the food is delivered, each friend can pay their share to the host from their wallet with one button. The group page shows everyone's share and who has paid, and the host is notified. The group link keeps working for a week after ordering, so there is time to pay.
- **Dishes by time of day:** a restaurant can set the hours a dish is served, such as 7 am to 11 am for breakfast, in India time; a time range past midnight works too, and the same time twice means all day. Outside those hours the menu shows **Served 7 am to 11 am** in place of the Add button, and a dish already in a cart shows as not available now.
- **Login codes by text message:** with `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID` in `.env`, login codes are sent by SMS through MSG91 and are never shown on screen, even if `SMS_DEMO` is on. Make a Flow template in MSG91 that uses `##otp##` for the code. If MSG91 cannot send it, the customer is asked to try again or use their email. Without the keys, `SMS_DEMO=1` still shows the code on screen for trying Tomato out.
- **No cutlery:** at checkout, customers can tick **Don't send cutlery** to cut plastic waste, for delivery or takeaway. The kitchen ticket says **No cutlery, please**, the order page shows it, and the restaurant's insights count how many orders asked for none.
- **Daily stock:** a restaurant can set how many of a dish it can make each day, such as 20 biryanis. Orders placed today, India time, count it down, and an order that is cancelled gives its portions back. The menu shows **Only 3 left today** near the end and **Sold out for today** at zero, and it starts full again the next day. If a cart asks for more than is left, the cart says how many are left and offers to keep that many. Two customers ordering the last one at the same moment cannot both get it.
- **Customer not answering:** at the door, the agent can press **Customer not answering**. The customer gets a notification and a warning on the order page to answer within 10 minutes. The agent's screen shows when they may give up, and after 10 minutes **Could not deliver** takes the food back and cancels the order. A cash order then counts as refused, like a refusal at the door; a paid order is not refunded, since the food was brought. If the customer answers in time, the delivery is completed with the code as usual.
- **Admin activity log:** every change an admin makes (approving agents, refunds, payouts, restaurant and menu edits, coupons, banners and the rest) is recorded with the admin's name, the time and what they sent. Passwords and other secrets are hidden, and photos are not kept. **Activity** in the admin menu lists the latest 200 changes and can search them by admin name or page, such as orders/12. Looking at pages is not recorded, and neither are changes that failed.
- **Admin two-step login:** after the password, an admin must type a 6-digit code. It is sent by SMS when MSG91 is set up and the admin has a mobile number, otherwise by email when email is set up. A code works once, for 10 minutes and 5 tries, and only its hash is stored. If neither SMS nor email can reach the admin, the password alone still works, so a new site is not locked out; set one up before going live. Customers, restaurants and agents log in as before.
- **Download or delete my data:** under **Your data** on the account page, customers can download everything Tomato keeps about them as a JSON file: profile, addresses, saved restaurants, orders with dishes, reviews, wallet, table bookings, dining bills, gift cards sent and help requests. They can also delete their account with their password, once no order is on its way. Their name, email, mobile number, addresses, saved restaurants, chats, notifications and logins are removed, and the address and notes on past orders are wiped. Orders, bills and reviews stay for the restaurants' records as **Deleted user**. Wallet money is lost, and the page says so first. The email can then be used for a new account.
- **Holiday closures:** on the restaurant's account page, **Closed days** lists the days it will be closed, such as festivals, up to 30 days and a year ahead. On those days, India time, it takes no orders and its card and page say **Closed today for a holiday**. Those days are left out of booked delivery times and table booking times, and the kitchen's status line says it is closed as set.
- **Support team accounts:** on **Team** in the admin menu, an admin adds support staff with a first password and can block them, which logs them out at once. Support staff log in at the same page and see only **Orders**, **Help requests** and **Customers**; payouts, reports, restaurants, agents, coupons, banners, activity and the team are for admins only, on the server as well as in the menu. Their changes appear under **Activity** with their name, and they need the same second login step as admins. Under **Your account**, admins and support staff set their own mobile number, which their login codes are texted to when SMS is set up, and change their password.
- **Sponsored restaurants:** on **Payouts**, a restaurant asks to be featured for one of the next four weeks for ₹1,499. An admin approves or declines it under **Sponsored**, with up to three restaurants a city each week. During that week the restaurant appears first on the home page in its city, in a **Sponsored** row, and its card says **Sponsored** wherever it is shown. Only restaurants open at the moment are in the row. The fee shows as its own column on the restaurant's payout page and in the payout report, and comes off that week's payout. Nothing is charged for a declined request.
- **Rating reminders:** half an hour after an order is delivered, a customer who has not rated it gets one notification asking how it was, which opens the order. The home page also asks **How was your order from …?** about their latest unrated order from the last three days. One tap on a star saves the rating, **Write a review** opens the full form, and **Not now** hides the question until their next order.
- **Agent emergency button:** on their orders page, an agent can press **I need help** at any time. Every admin and support person gets a notification, and a red box above all their admin pages shows the agent's name, a **Call** button, a map link to where the phone was, and the order they were on. It stays there until someone writes what was done and marks it handled, which goes in the activity log. The agent sees that help is on the way, with the police number, and can say **I'm safe now**. If the phone cannot share its location, the agent's last known place is used.
- **Agent documents:** while waiting for approval, and later under **Documents** (or **Your documents** on a phone), an agent uploads a photo of their driving licence and vehicle registration (RC), with the number and expiry date. The photos are not public: only the agent and admins can open them. Under **Agents**, an admin views each photo and approves it, or declines it with a reason the agent sees. An agent can only be approved once both are approved and in date. A week before one expires the agent is reminded once; when it expires they are taken offline and cannot go online again until the renewed one is approved. Agents who joined before this change need to upload theirs too.
- **Kitchen staff logins:** under **Account**, a restaurant owner adds staff with a first password, and can block them, which logs them out at once. Staff log in at the same page and see **Orders**, **Table bookings**, **Menu** and **Past orders**. They accept and run orders, answer table bookings, set busy mode or pause new orders, and mark dishes sold out or available. They don't see sales, payouts, insights, dining bills or reviews, and can't edit dishes, deals, hours or closed days, open or close the restaurant, or add staff. The server refuses all of these, not only the menu. New orders and table bookings notify staff as well as the owner.
- **Sponsored results:** each approved sponsored week shows, on the restaurant's **Payouts** page and the admin's **Sponsored** page, how many people saw the card in the Sponsored row, how many tapped it, and the orders and food sales that followed. A person counts once a week however often they reload. An order counts when the customer tapped the card while logged in that week, ordered from that restaurant afterwards in the same week, and the order was not cancelled. The admin page keeps the last two months of sponsored weeks.
- **Delivery times that learn:** once a restaurant has 5 delivered orders in the last 30 days, the delivery time customers see is the middle time from order to door of its last 20, rounded to 5 minutes. It is used on the card, sorting by fastest, the bill and the on-time promise. Busy mode still adds its extra minutes. Booked, takeaway and Food Rescue orders are left out. Until then, the time set for the restaurant is used, and the admin's form always edits that one. The kitchen sees the time customers see and how many orders it came from. It is worked out again every 10 minutes.
- **Allergy warnings:** under **Account**, a customer ticks what they are allergic to: nuts, dairy or gluten. On every menu, a dish that the restaurant has tagged with one of them shows a red warning. At checkout, a box lists the dishes that contain them, and **Place order** stays off until the customer ticks that they know. The check uses the dish's tags as they are now, not when it went into the cart. The allergies are in the customer's data download and are wiped if they delete their account.
- **Delivery times by distance:** the time on a restaurant is its kitchen time plus the ride to your address, at about 4 minutes a km, so a restaurant round the corner shows a shorter time than the same one across town. Once 5 orders are delivered, the kitchen time is learned from how long the last 20 took from order to pickup. Without an address, a typical 3 km ride is assumed. The bill and the on-time promise use your own time, and takeaway orders leave the ride out. The kitchen's **Orders** page shows its learned kitchen time.
- **Daily lunch:** under **Account**, a customer sets up to 3 lunch plans: a dish, how many, the weekdays, a time from 11:30 am to 3 pm and an address. Two hours before lunch on those days, Tomato books the order for that time and pays for it from the wallet, then sends a notification with a link to the order. When it cannot be placed, because the wallet is short, the dish is not available or the restaurant is closed, nothing is charged and the customer is told why. Each plan can skip its next day, be paused and resumed, or be deleted. Plans are in the customer's data download.
- **Kitchen activity:** every kitchen action that staff can do is recorded with who did it, once it has worked: accepting (with the cooking time), rejecting (with the reason), more time, a dish run out, ready, takeaway handed over, table bookings answered, dishes marked sold out or available, busy and pause. The owner sees the last 30 days under **Account** in the restaurant dashboard, with their own actions marked. Staff cannot see it.
- **Emergency alerts by text:** when a delivery agent presses the emergency button, every active admin and support person with a mobile number also gets a text message with the agent's name, number and location, so staff who are not looking at Tomato hear about it. It needs a second MSG91 Flow template, `MSG91_ALERT_TEMPLATE_ID`, that uses `##name##`, `##phone##` and `##place##`. If it is not set up, or the text fails, each of them gets an email with a map link instead. The alert on the admin pages says how it went out.
- **Combo meals:** on the restaurant dashboard's **Menu**, the owner chooses **Make a combo**: a name, 2 to 4 different dishes and a price below what they cost on their own (each at its lowest size). Combos come first on the menu, with the dishes in them, the full price struck out and the saving. A combo goes in the cart as one item, and the bill, the kitchen and the invoice show its dishes. It is veg only if every dish is, carries the allergens of all of them, and is hidden from customers while any of its dishes is sold out or not served at that hour. Dishes with a daily stock cannot be in a combo. A combo cannot be edited; delete it and make a new one.
- **Dish ratings for owners:** the restaurant dashboard's **Insights** has **How your dishes are rated**: each dish's average stars and number of ratings in the last 7 or 30 days, lowest first, with ratings under 3 stars in red, so the dishes that need attention stand out. On the menu, customers see a dish's rating only once 3 people have rated it, so one early rating does not stand for the dish.
- **Kitchen order tickets:** on the restaurant dashboard's **Orders**, each order being cooked or ready has **Print ticket**. The ticket (KOT) is sized for an 80 mm receipt printer and prints on its own: the order number, delivery or takeaway with the customer's first name, the booked time, when it must be ready, each dish with its quantity, size and add-ons, "No cutlery" and the note. It never shows the customer's address or phone number. Ticking **Print a ticket when I accept an order** prints one every time an order is accepted; this is remembered on that device only, as the printer belongs to it.
- **Busy areas for agents:** while online and between deliveries, an agent sees **Where orders are coming from**: a map of their city with about 1 km squares shaded by how many orders came from them in the last hour (darker is busier), and the same areas listed by name with their counts. Orders are counted by where the restaurant is, since that is where agents pick up, so nothing about where customers live is shown. Unpaid orders and other cities are left out, and it refreshes every minute.
- **Refund abuse checks:** support staff see each customer's last 60 days next to a help request: refunds and their total, complaints about missing, wrong or poor dishes, delivered orders and refused cash orders. A customer with 3 or more refunds, or 3 or more such complaints, is **Flagged for refunds**, with a warning before any refund. Admins can list flagged customers under **Customers** and clear a flag with a note, which is kept in the activity log; only what happens after that counts again. Late deliveries and other problems never count.
- **Notes on each dish:** in the cart, **Add a note for the kitchen** under a dish takes a short note of up to 80 letters, such as "less spicy, no onion". It applies to every one of that dish on that line. The note shows at checkout, on the order page, on the kitchen's order list and printed ticket, and for admins, and **Order again** keeps it. Typing a note does not change the price. Group orders have no dish notes.
- **Photo proof at the door:** when a paid order is to be left at the door, the agent finishes it with **Take a photo and finish** instead of a code. The phone opens its camera, and the photo is shrunk and saved afresh, so where and when it was taken is not kept. The customer sees it under **Left at your door** once the order is delivered, and support sees a link to it on any help request about that order. Without a photo, food left at the door cannot be marked delivered.
- **Restaurants answer complaints:** when a customer reports a missing, wrong or poor dish, the restaurant owner gets a notification and finds it under **Complaints**, with the dishes, the customer's words and photos, and only their first name. The owner picks **The customer is right** or **We disagree** and explains, which can be changed until support closes the request. Support sees the answer on the help request before refunding, and admins are notified of it. The customer is not shown it, and kitchen staff logins cannot see complaints. Late deliveries and other problems stay with Tomato.
- **Bicycle agents:** an agent who rides a bicycle needs no driving licence or registration to be approved or go online. They are only offered, shown and allowed to accept trips of up to 4 km from the restaurant to a known address, so longer ones go to scooters and motorcycles. Once a bicycle has the order, the customer's expected time allows half as long again for the ride. Agents see what they ride on their home page and can change it while offline; switching to a scooter or motorcycle needs approved papers before going online.
- **Upload a menu from a spreadsheet:** on the menu page, **Add from a spreadsheet** takes a CSV file with the columns name, price, section, veg and, if wanted, description (save the sheet as CSV from Excel or Google Sheets; **Download a sample file** shows the layout). Every row is checked with the same rules as adding a dish by hand, and the preview says what is wrong with each bad row, such as a price in words, veg not written as yes or no, or a dish already on the menu or earlier in the file. **Add N dishes** then adds all the good rows at once, up to 200. Photos, sizes and add-ons are added afterwards by editing each dish. Restaurant owners and admins can do this; kitchen staff cannot.
- **Cash comes off agent payouts:** on **Payouts**, an agent who still holds customers' cash from cash orders is shown as, for example, "Earned ₹300, less ₹200 of customers' cash they hold", with ₹100 to send. Marking the week paid keeps that cash back from their pay and records it as deposited, so their cash in hand drops to match and cash orders open up again for them. Earnings never go below nothing: an agent holding more cash than they earned is sent ₹0 and still holds the rest. The agent's notification and their **Earnings** page say how much was sent and how much covered the cash.
- **Tell me when it opens:** on a restaurant that is closed, paused or on holiday, a customer taps **Tell me when it opens**. As soon as it takes orders again they get one notification, "Forno Rosso is open now", which opens the restaurant. They can cancel it, a request is forgotten after a week, and a customer can wait on up to 20 restaurants. Visitors who are not logged in are asked to log in first. The requests are included in **Download my data**.
- **Egg dishes:** a restaurant can mark a dish as **Egg** as well as veg or non-veg, in the menu editor or by writing "egg" under veg in a menu spreadsheet. Egg dishes have their own amber mark, which also shows in the cart and in orders. A dish cannot be both veg and egg, and a pure veg restaurant cannot add one. In veg mode egg dishes are hidden, unless the customer turns on **Egg is fine**, which is kept on the device like veg mode.
- **Restaurant warnings:** the admin **Restaurants** page puts restaurants that need a look at the top, with the reason: rejecting 10% or more of their orders, a dish running out in 10% or more, or complaints about the food (missing, wrong or poor dishes) on 5% or more. Each warning gives the numbers, such as "Rejected 3 of 12 orders (25%) in the last 30 days." A restaurant needs at least 10 orders in 30 days to be judged. An admin dismisses a warning with a note on what they did, which hides it for 30 days and is kept in the activity log.
- **Two orders in one trip:** for 10 minutes after picking up an order, an agent is offered one more order from the same restaurant if it is ready and its drop is on the way (adding at most 2 km to the second customer's ride). **Take it along** puts it with them at once; they deliver the first, then the second, which shows as **Next stop**. Both customers see the agent move on the map, and the second sees "One stop before you". An agent carries at most two orders, and **No thanks** hides the offer. The second customer's expected time moves later by 5 minutes for the first handover plus the ride the first stop adds; if the food is still more than 10 minutes past the promised time, the usual late credit applies.
- **Today's special:** in **Menu**, the restaurant owner taps **Make today's special** on a dish. Customers then see a **Today's special** section first on the menu, with that dish, until midnight India time. The owner can choose another dish or tap **No special today**. Kitchen staff cannot change it.
- **Large orders with notice:** an order of ₹3,000 or more in food, or 15 dishes or more, must be booked at least 2 hours ahead so the kitchen can prepare. Checkout then offers only **Schedule for later**, explains why, and lists only times far enough ahead. The server refuses such an order for now or too soon.
- **Price change history:** each time a dish's price changes, by the owner or an admin, it is logged. Admins see the latest 50 changes under **Price changes** on the restaurant's page, such as "Penne Arrabbiata: ₹279 to ₹299 +₹20". When a customer uses **Order again**, the cart says which dishes cost more than they paid last time; the cart always uses today's prices.
- **Agent breaks:** an online agent with no delivery can tap **Take a break: 15 minutes** or **30 minutes**. Until it ends they stay online but are offered no orders, and any order already offered to them goes to someone else. The break ends by itself, or with **End break now**, and going offline ends it too. Admins see "On a break until 11:30 pm" in **Agents**.
- **Where the pay came from:** in **Earnings**, each week shows trip pay, tips (including those added after delivery), rush hour pay, rain and late night fees, and goal bonuses, which add up to the week's total. It also says how many customers tipped and the average tip.
- **Saved review replies:** on **Reviews**, the owner opens **Saved replies** and keeps up to 10, such as "Thank you, {name}! See you again soon." When replying to a review, one tap on a saved reply fills the reply with the customer's first name in place of {name}, ready to edit before saving. Kitchen staff do not see reviews or saved replies.
- **Favourite dishes:** on a restaurant's menu, a customer taps the heart beside a dish. Their hearted dishes, up to 50, appear on the home page under **Your favourite dishes**, newest first, each with its restaurant and an **Add** button for the cart. Tapping the heart again removes it. They are part of **Download my data** and are deleted with the account.
- **Quiet-hours deals:** in **Menu**, the owner can give their deal hours, such as 3 pm to 6 pm, to fill quiet times. Customers see the hours with the deal, such as "20% off up to ₹100, 3:00 pm to 6:00 pm". It comes off only on orders placed in those hours, India time, and outside them the cart says it is not on now. With no hours, the deal runs all day as before.
- **End-of-day summary:** at 11:30 pm India time, every admin gets one note in the bell, such as "Tomato on Sat, 26 Dec: 42 orders, ₹18,400 in sales", with how many were delivered, cancelled or late, how many help requests came in and how many new customers joined. A day with no orders sends nothing, and each day is sent once even if the app restarts.
- **Your year on Tomato:** once a customer has a delivered order this year, **Account** shows "Your 2026 on Tomato": how many orders and places, how much they spent and saved through deals, coupons and Gold, the restaurant they ordered from most (with a link) and their dish of the year. Only delivered orders count, by India time.
- **Announcements:** under **Announcements**, an admin writes a title and an optional message and sends it to every active delivery agent, or to every restaurant owner and their staff. It arrives in their notification bell and opens their home page. Pending and blocked accounts get nothing. The page lists what was sent, to how many people, when and by whom. Only admins can send them, not support staff.
- **Pause a city:** on the admin **Dashboard**, under **Pause deliveries**, an admin stops new delivery orders in one city for 1, 2, 3 or 6 hours and gives a reason, such as heavy rain. It ends on its own, or the admin resumes it sooner. Customers in that city see "Deliveries in Bhubaneswar are paused until 3:25 pm" with the reason on the home page, and a delivery order is refused with the same reason. Orders already placed carry on, and pickup orders and deliveries booked for after the pause still work. Other cities are not affected.
- **Stamp cards:** in **Menu**, a restaurant owner sets a stamp card, such as ₹100 off every 5th order, or ends it. Every order from the same customer that is not cancelled is a stamp. The restaurant page shows the customer's stamps and how many orders are left, and the reward comes off at checkout as "Stamp card reward", on top of the restaurant's deal and before any coupon. Like the deal, it comes off the restaurant's payout.
- **Report a review:** under **Reviews**, a restaurant owner taps **Report to Tomato** on a review that is about another restaurant, abusive or shares personal details, and says why. Each review can be reported once, and admins get a notification. Reported reviews are listed at the top of the admin **Restaurants** page, where an admin hides the review or keeps it. Hiding removes the words and photos for everyone, and the stars still count, as with any hidden review. The owner is told either way, and decisions stay listed for 30 days.
- **Hide a restaurant:** on a restaurant page, a customer taps **Not for me? Hide from my home page**. It no longer shows in their home page lists, shelves or offers, but still comes up when they search for it, and its page says it is hidden with **Show it again**. **Account** lists hidden restaurants with **Show again**. They are part of **Download my data**, and deleting the account forgets them.
- **Rate the help:** when support closes a help request, the customer is told and can rate the help from 1 to 5 stars on the request's page, with an optional comment, once and within 7 days. On **Help requests**, admins (not support staff) see the last 30 days: each person's average and number of ratings, for the requests they closed, and the latest ratings of 1 or 2 stars with their comments.
- **Agents waiting at the counter:** before pickup, the delivery agent taps **I'm at the restaurant**. The restaurant's owner and staff get a notification, and the order card says "Sonu Kumar is waiting at the counter, since 9:15 pm". The time from then to pickup is counted: when agents waited 10 minutes or more in at least 20% of a restaurant's orders over 30 days, admins see a warning on **Restaurants**, which they can dismiss like the others.
- **A note from the kitchen:** on each order card in **Orders**, the restaurant's owner or staff can tap **Send Riya a note** and write up to 200 characters, such as "We are out of Coke, sending Sprite instead", up to 3 notes an order and until it is delivered. The customer gets a notification, and the order page shows the notes under "From Forno Rosso". Each note is in the kitchen activity log with who sent it.
- **Gift Tomato Gold:** in **Gift cards**, besides the money amounts there is **Tomato Gold, 90 days** for ₹149, paid from the wallet or the demo payment page. The friend adds the code like any gift card, and instead of wallet money they get 90 days of Gold: free delivery from ₹199 and money off, added on top of any Gold they already have. Both lists show it as "90 days of Gold".
- **Spice level:** when editing a dish in **Menu**, the owner can tick **Customers choose how spicy**. The customer then picks Mild, Medium or Hot when adding it, and the same dish at two levels is two lines in the cart. The kitchen sees "Penne Arrabbiata (Hot)", and so do the order page and the invoice. **Order again** keeps the level, or drops it if the restaurant no longer offers one.
- **Price drop alerts:** when a restaurant or an admin lowers a dish's price, every customer who saved it as a favourite dish gets a notification such as "Penne Arrabbiata is now ₹229. It was ₹279 at Forno Rosso." It links to the restaurant, and their favourite dishes shelf shows the new price at once. Only the first cut in 24 hours is told, so a price going up and down does not flood anyone, and customers who hid the restaurant are not told.
- **Wrong map pin:** after pickup, the delivery agent can tap **Map pin is wrong** once. The customer gets a notification asking them to call or chat with the agent, and in **Account** the saved address with that pin says "A delivery agent could not find you at this pin" in red, also when choosing it at checkout, until they move the pin.
- **Monthly food budget:** in **Account**, a customer can set how much they want to spend on Tomato each month, from ₹500 to ₹1,00,000. A bar shows what they spent this month in India time, counting card, cash and wallet money but not cancelled or unpaid orders, and turns red past 80%. At checkout, an order that takes them over the budget shows "This order takes you ₹253 over your ₹500 budget for January". It is a heads-up, so they can still order.
- **Repeat customers:** each order card in the kitchen's **Orders** says whether the customer has ordered there before, such as "4th order from Riya", counting only delivered orders from this restaurant, or "Omar's first order from you", so the kitchen can take extra care with newcomers and regulars.
- **Recently viewed:** the home page has a **Recently viewed** shelf with the last 8 restaurants opened on this device, newest first, leaving out hidden ones. The list stays on the device and is cleared at logout, so someone else using the same phone does not see it.
- **Search past orders:** **Orders** has a search box. Typing "biryani", "Forno" or "#12" finds the customer's own orders by dish, restaurant or order number, searching all of them rather than just the latest 100.
- **Agent compliments:** when a customer gives the delivery 4 or 5 stars, they can tap what the agent did well: **Polite**, **On time**, **Handled food with care** or **Went the extra mile**. The agent's home screen shows, under their rating, how often customers said each in the last 90 days.
- **Notes about customers:** on **Customers**, admins and support staff can open **Notes** on any customer and add private notes of up to 300 characters, such as "Prefers calls in Hindi" or "Refund already given for a cold pizza", shown newest first with who wrote them. The author or an admin can delete a note. Customers never see them, and they are deleted with the customer's account.
- **Restaurant questions and answers:** on **Menu**, a restaurant owner can answer up to 8 questions customers often ask, such as "Is there parking?" or "Do you use onion and garlic?". They show under **Good to know** on the restaurant's **Overview** tab, where each question opens to show its answer. Only the owner can change them, not kitchen staff.
- **Minimum order:** on **Menu**, a restaurant owner can set the smallest food total they deliver, from ₹50 to ₹1,000. The restaurant page lists it, the cart says "Forno Rosso delivers orders from ₹400. Add ₹121 more, or pick it up yourself", and checkout will not place a delivery order below it. Orders the customer picks up have no minimum.
- **Wallet statement:** on **Wallet**, a customer can choose **Download statement** to save every wallet entry as a spreadsheet file (CSV): the date in India time, what it was, the order number, the amount and the balance after it.
- **Pickup ratings:** after picking up, a delivery agent can open **Rate the pickup** on their delivery card and give 1 to 5 stars for how ready and well packed the order was. For 3 stars or fewer they can add "Kept me waiting" or "Poorly packed". The restaurant sees the average, and how often each problem came up, under **Pickups** in **Insights**.
- **Booked order reminder:** when an order booked for later reaches the time the kitchen should start it, the customer gets a notification too ("Your booked order is starting"), with the restaurant and the booked time.
- **Customer dish photos:** when rating an order with photos, a customer can choose which dish each photo shows. On the menu, that dish gets a **Customer photos** link with up to 4 of them, newest first. Photos of a review an admin hides are not shown.
- **Back-in-stock alerts:** under a sold-out dish, a customer can choose **Tell me when it is back**. When the kitchen or an admin makes the dish available again, everyone who asked gets one notification that links to the restaurant. Tapping the link again cancels it.
- **Accept orders automatically:** on **Menu**, an owner can set a cooking time from 5 to 90 minutes. Every new order is then accepted within seconds, as if the kitchen had pressed **Accept**, and offered to an agent. Booked orders are accepted when it is time to start them. **Turn off** goes back to accepting each order by hand.
- **Cancellation reasons:** **Cancel order** opens a short panel where the customer can say why ("Changed my mind", "Ordered by mistake", "It is taking too long" or "Wrong address or dishes") or just cancel. The restaurant sees how many orders customers cancelled, and why, under **Cancelled by customers** in **Insights**.
- **Closing soon:** in the last 30 minutes before a restaurant closes, India time, its card says "Closes in 20 min", so customers know to order now. Restaurants open 24 hours never show it.
- **We miss you coupons:** on **Coupons**, an admin can choose **Send to lapsed customers** on an active coupon and pick 30, 60 or 90 days. Customers whose last delivered order is older than that get a notification with the code, each only once per coupon. A restaurant's own coupon goes only to its past customers, and blocked or deleted accounts are left out.
- **Kitchen delay notice:** when the kitchen adds minutes to an order it is cooking, the customer gets a notification ("Forno Rosso needs 10 more minutes for order #12") that links to the order.
- **Prep list:** when orders are booked for later today, the kitchen's **Orders** page has a **Prep list** that adds up every dish they need, with sizes and choices, most first, so the kitchen can prepare ahead.
- **Edit your review:** for 24 hours after rating an order, a customer can choose **Edit your review** to change the food stars and the words. Photos and the delivery rating stay as they were. A changed review says "(edited)" on the order and on the restaurant page.
- **Jain dishes:** restaurants can tag a veg dish **Jain** (no onion, garlic or root vegetables). It shows a green Jain badge on the menu, and dish search has a **Jain** filter. A combo is Jain only if every dish in it is.
- **Usual tip:** checkout starts with the tip the customer chose on their last delivery order in this browser, and says so. It is kept on the device only and forgotten at logout.
- **Search:** `GET /api/restaurants/suggest` gives the suggestions. Popular searches are the dishes ordered most in the last 30 days. Searches are not stored on the server; recent ones stay in the browser, like the Veg mode and theme choices.
- **Dark mode and install:** colors are variables at the top of `client/src/styles.css`, with the dark ones under `[data-theme='dark']`. `client/src/Theme.jsx` has the switch and the install button. The app's name and icons are in `client/public/manifest.webmanifest` and `client/public/icons`.
- **Hosting:** the app accepts connections only from the same computer unless `HOST` is set, for example to `0.0.0.0`. Use HTTPS, and set `TRUST_PROXY=1` if the app runs behind one HTTPS proxy.

## Limits

- Distances, and the fees based on them, are straight lines, not road distances. Delivery is limited to the cities in `client/src/cities.json`.
- An order left at the door is marked delivered on the agent's word, with no photo.
- Each restaurant has one set of hours for every day of the week, with no holidays or breaks.
- Taxes are a flat 5% on food. Fees and packaging are not taxed, unlike a real GST bill.
- Online payment has been built for Razorpay's Test Mode. Have the payment code reviewed before using live keys.
- Razorpay cannot call the app, so it asks Razorpay instead. A payment that a bank approves more than 15 minutes after ordering is not noticed and has to be refunded from the Razorpay dashboard.
- Money added to a wallet is demo money, but it pays for orders. Before taking real payments, empty the wallets with `DELETE FROM wallet_entries`. Once Razorpay keys are set, adding money and buying Gold online are turned off until a real payment is built for them.
- Invoices are simple receipts without a GST number.
- Agents must keep the page open and the screen on to share their location. Arrival times assume about 20 km/h and do not know about traffic.
- Notifications stop when the browser or every Tomato tab is closed. On phones they appear only inside the page.
- The only emails are password reset links. No text messages are sent. An admin can also set a new password for a restaurant.
- Each restaurant has one login, and its staff share it. Restaurants without one are run by the admins.
- Installing needs `localhost` or an HTTPS site. The installed app needs an internet connection, like the website.
- The security checks were done during development. Arrange an independent review before using it with real customers.

The [build plan](PLAN.md) describes how the project was put together. Photos are from [Unsplash](https://unsplash.com/license), and the restaurants are fictional.
