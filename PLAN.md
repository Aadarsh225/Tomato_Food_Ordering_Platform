# Tomato: build plan

Tomato is an online food ordering system with four logins: customer, restaurant, delivery agent and admin.

All 138 days are complete. See the [README](README.md) to run the app.

**Stack:** React (Vite), Node.js with Express, PostgreSQL, Socket.IO for live updates.

## How an order moves

(Waiting for payment →) Placed → Confirmed → Preparing → Ready → Picked up → Delivered

- The restaurant accepts the order with a cooking time, then marks it ready. The admin does this for restaurants without a login.
- Once confirmed, the order is offered to the nearest online agent who is free, for 45 seconds.
- If they reject it or do not answer, the next nearest is asked. After everyone has been asked, it opens to all online agents.
- The admin can also offer it to one chosen agent. That offer has no time limit.
- The agent completes delivery by entering the 4-digit code shown to the customer.
- An order booked for later waits until it is time to start it.
- The restaurant can reject an order until it is confirmed.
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

## Next stage

| Day | Work | Done when |
|---|---|---|
| 11 | Map pins for addresses and restaurants, restaurant map, distances | A customer can find the nearest restaurant on the map |
| 12 | Live delivery tracking with an arrival time, and a demo ride | The customer sees the agent move on the map |
| 13 | Nearest agent first, a countdown to accept, fees and agent pay by distance | An order reaches the closest free agent by itself |
| 14 | Agent directions, call button, daily and weekly earnings | An agent can finish a delivery without leaving the app |
| 15 | Restaurant login | A restaurant can run its own orders and menu |
| 16 | Sizes and add-ons, favourites, reorder, tips, scheduled orders | A past order can be repeated in one tap |
| 17 | Notifications, and chat between customer and agent | Both sides are told about new messages |
| 18 | Razorpay in test mode, invoices, password reset by email | A test payment completes an order |
| 19 | Home page with kinds of food, offers, past orders and top rated places | A customer can find food without typing |
| 20 | Menu sections and search, dish ratings, review photos and restaurant replies | A customer can find and judge a dish quickly |
| 21 | Tomato Gold, a wallet, and rewards for inviting friends | A member's bill shows what they saved |
| 22 | Help requests with photos, answers and wallet refunds | A complaint goes from customer to refund |
| 23 | Dark mode, and installing Tomato as an app | The app can be installed and is readable in both modes |
| 24 | Opening hours, bookings while closed, and packaging, platform, small order, late night and rain fees | Prices and opening times work like on Zomato |
| 25 | Search suggestions, recent and popular searches, and Veg mode | A customer finds a dish in two or three key presses |
| 26 | Delivery instructions, directions to reach, and orders for someone else | An agent can deliver without calling anyone |
| 27 | Dining out: table bookings | A customer books a table and the restaurant confirms it |
| 28 | Collections and foodie profiles | Restaurants are grouped into lists, and reviewers have a public page |
| 29 | Restaurant page tabs, photos, directions and similar restaurants | A customer learns about a restaurant before ordering |
| 30 | Food Rescue | Cooked food from a cancelled order goes to someone nearby instead of the bin |
| 31 | Gift cards | A customer sends credit to a friend, who adds it to their wallet |
| 32 | Restaurant partner signup and weekly payouts | An owner joins without the admin typing their details, and sees what they earn |
| 33 | Notification inbox and tips after delivery | Missed updates wait under a bell, and a customer can thank the agent once the food arrives |
| 34 | Restaurant deals and "Complete your meal" | A restaurant runs its own offer that applies without a code, and the cart suggests dishes that go with the order |
| 35 | Live order bar and kitchen busy mode | Customers see their order's progress on every page, and a kitchen in a rush can slow down or pause new orders |
| 36 | Paying the bill when dining out | A diner pays the restaurant's bill through Tomato with money off, and the restaurant sees it and is paid for it |
| 37 | Delivery agent goals and rush-hour pay | Agents earn extra for daily goals and for deliveries in the lunch and dinner rush, and see their progress |
| 38 | Admin reports and home page banners | The admin downloads orders, payouts and agent earnings as spreadsheets, and runs banners on the home page |
| 39 | Dish search and dish tags | Customers search dishes across all restaurants and filter for healthy, spicy or no nuts, dairy or gluten; restaurants tag dishes and add calories |
| 40 | Share live tracking | While an order is on its way, the customer shares a link; anyone with it sees the status, map and arrival time without logging in, with no names, phone numbers or address |
| 41 | Restaurant insights | Restaurants see food sales per day, top dishes, busiest hours, how their rating is changing and how many customers came back, for the last 7 or 30 days |
| 42 | Agent cash in hand | Cash collected on cash-on-delivery orders is tracked per agent; past ₹2,500 they get no cash orders until they deposit it, and the admin sees who holds how much |
| 43 | Personalised home page | New home page rows: Because you ordered (the customer's favourite kind of food), Trending near you this week, and New on Tomato |
| 44 | Delivery range | Each restaurant delivers up to a set distance (12 km unless the admin changes it); restaurants out of range say Too far to deliver, and checkout refuses them |
| 45 | A dish runs out after ordering | The kitchen marks a dish on an order as run out; the customer removes it for a wallet refund or cancels the order |
| 46 | Cash-on-delivery safety | Agents report cash orders refused at the door; after two, the customer must pay online until an admin allows cash again |
| 47 | Agent shift booking | Agents book lunch, evening or dinner shifts for the next 3 days, 5 places each; agents on a booked shift are offered orders first |
| 48 | Hygiene rating and food licence | Admins record each restaurant's FSSAI licence number and hygiene rating with its inspection day; customers see them on the restaurant page, and the top two ratings on cards |
| 49 | Log in with a one-time code | Customers log in with their mobile number and a 6-digit code that works for 5 minutes and 5 tries; with no SMS service, a demo text message shows the code, only when SMS_DEMO=1 |
| 50 | Group ordering | A customer starts a group order and shares its link; friends add the dishes from their own carts, the host closes the group and checks out everyone's dishes as one order, and everyone sees who ordered what |
| 51 | More cities | Tomato serves Bhubaneswar, Cuttack and Puri; each restaurant's city comes from its map pin, customers see the restaurants in their city, orders go only to agents in the same city, and admins filter restaurants by city |
| 52 | Hindi | Guests and customers switch the top bar, home page, restaurant pages, cart, checkout, bill and order status between English and Hindi; the choice is remembered, and menus stay as the restaurants wrote them |
| 53 | Payout statements | Admins see what each restaurant and agent earned in each finished week and mark it paid with a bank reference; restaurants and agents are told, and see it on their payout and earnings pages. No money moves |
| 54 | Takeaway orders | Customers choose to pick up the order themselves: no address, delivery fee, tip or agent; they show their code at the counter and the kitchen marks it handed over |
| 55 | On-time promise | Each delivery order gets a promised arrival time; more than 10 minutes late, the customer gets ₹50 in their wallet and a note; an admin report shows how often each restaurant and agent is late |
| 56 | Split the group bill | When a group order is placed, each friend's share of what was paid follows what their dishes cost; after delivery they pay it to the host from their wallet, and everyone sees who has paid |
| 57 | Dishes by time of day | Restaurants set the hours a dish is served, such as breakfast only in the morning; outside them the menu shows the hours and the dish cannot be ordered |
| 58 | Login codes by text message | With MSG91 keys in .env, login codes are sent by real SMS and never shown on screen; tests use a stand-in SMS service |
| 59 | No cutlery | Customers can tick "Don't send cutlery" at checkout; the kitchen ticket and order page show it, and restaurant insights count those orders |
| 60 | Daily stock | Kitchens set how many of a dish they can make each day; orders count it down, the dish sells out by itself at zero, cancelled orders give portions back, and it starts full again the next day |
| 61 | Customer not answering | At the door, the agent can mark the customer as not answering; the customer is alerted, and after 10 minutes the agent can take the food back: a cash order counts as refused, a paid one is not refunded |
| 62 | Admin activity log | Every admin change is recorded with who made it, when and what was sent, without passwords; a new Activity page lists and searches it |
| 63 | Admin two-step login | Admins enter a 6-digit code sent by SMS or email after their password, whenever one of those can reach them; other accounts log in as before |
| 64 | Download or delete my data | Customers can download everything Tomato keeps about them as a file, and delete their account: personal details are wiped while orders and bills stay without their name |
| 65 | Holiday closures | Restaurants mark days ahead as closed; on those days they take no orders, customers see "Closed today for a holiday", and the days cannot be chosen for booked deliveries or tables |
| 66 | Support team accounts | Admins add support staff, who can handle orders, help requests and customers but not money, settings or other staff; staff set their own mobile number for login codes |
| 67 | Sponsored restaurants | A restaurant asks to be featured for a week; once an admin approves, it heads the home page in its city with a Sponsored label, and the fee comes off that week's payout |
| 68 | Rating reminders | Half an hour after delivery, one reminder to rate an unrated order; the home page asks how the latest order was, with one-tap stars |
| 69 | Agent emergency button | An agent presses I need help; every admin and support person is alerted at once with the agent's phone and location, and the alert stays on their pages until someone records what was done |
| 70 | Agent documents | Agents upload their driving licence and vehicle registration; an admin approves each before the agent, expired papers keep an agent offline, and a reminder comes a week before expiry |
| 71 | Kitchen staff logins | A restaurant owner adds staff logins that run orders, table bookings and sold-out switches, without money, settings, menu editing or other staff |
| 72 | Sponsored results | Each sponsored week shows the restaurant and admin how many people saw the card, how many tapped it, and the orders and sales that followed |
| 73 | Delivery times that learn | Each restaurant's delivery time is worked out from how long its recent orders really took, and used on its card, the bill and the on-time promise |
| 74 | Allergy warnings | Customers save their allergies; dishes tagged with them are flagged on menus, and checkout asks them to confirm before ordering such a dish |
| 75 | Delivery times by distance | The time shown is the kitchen's own time, learned from order to pickup, plus the ride to the customer's address; cards, the menu, the bill, the on-time promise and the order page all use it |
| 76 | Daily lunch | A customer picks a dish, weekdays and a lunch time; two hours before, Tomato books it from their wallet, and they can skip a day, pause, or are told when it could not be ordered |
| 77 | Kitchen activity log | Accepting, rejecting and readying orders, sold-out switches, busy and pause are recorded with who did them; the owner reads the last 30 days under Account |
| 78 | Emergency alerts by text | The emergency button also texts every active admin and support phone through MSG91, or emails them when texts are not set up or fail; the alert shows how it went out |
| 79 | Combo meals | Owners bundle 2 to 4 dishes at a lower price; combos lead the menu with the saving, are ordered as one line naming their dishes, and hide while any dish is sold out |
| 80 | Dish ratings for owners | Insights lists how each dish was rated in the period, lowest first; the menu shows a dish's rating only once 3 customers have rated it |
| 81 | Kitchen order tickets | Each accepted order can print a receipt-width ticket with its dishes, ready-by time, note and no-cutlery, never the customer's address or phone; it can print on its own when an order is accepted |
| 82 | Busy areas map for agents | Online agents see a shaded map and list of the areas of their city with the most orders in the last hour, counted by restaurant location in 1 km squares, never by customers' addresses |
| 83 | Refund abuse checks | Customers with 3 or more refunds, or 3 or more complaints about dishes, in 60 days are flagged; support sees the history before refunding, and admins list flagged customers and clear a flag with a note |
| 84 | Notes on each dish | Customers add a short note to a dish in the cart, such as "less spicy"; the kitchen sees it on the order and the printed ticket, and reordering keeps it |
| 85 | Photo proof at the door | Food left at the door is finished with the agent's photo of it there; the customer sees it on the order and support sees it on any help request |
| 86 | Restaurants answer complaints | Owners see complaints about missing, wrong or poor dishes with the customer's photos and first name only, agree or disagree with a note, and support sees that answer before refunding |
| 87 | Bicycle agents | Agents on bicycles need no licence or registration, are only offered trips of up to 4 km, and their rides are timed slower; agents change their vehicle while offline |
| 88 | Upload a menu from a spreadsheet | Owners and admins upload a CSV of dishes, see a preview with the problem on each bad row, then add all the good rows at once; a sample file can be downloaded |
| 89 | Cash comes off agent payouts | When an admin pays an agent's week, customers' cash the agent still holds comes off the payout and counts as deposited; admins and agents see the breakdown |
| 90 | Tell me when it opens | On a closed or paused restaurant, a customer asks to be told when it opens; they get one notification when it takes orders again, can cancel, and the request expires after a week |
| 91 | Egg dishes | Dishes can be marked egg as well as veg or non-veg, with their own mark; veg mode hides egg dishes unless the customer chooses "Egg is fine"; a menu spreadsheet can say egg |
| 92 | Restaurant warnings | The admin restaurant list flags restaurants whose last 30 days show too many rejected orders, dishes running out or complaints about the food, with the numbers; an admin dismisses a flag with a note for 30 days |
| 93 | Two orders in one trip | Just after a pickup, an agent is offered a second ready order from the same restaurant whose drop is on the way; they deliver both in turn, both customers see the agent move, and the second sees "one stop before you" |
| 94 | Honest times on shared trips | The second order on a trip expects its food later by one more handover and the way round the first stop, in the order page, the bar on every page and the live arrival time |
| 95 | Today's special | The owner makes one dish today's special from the menu editor; customers see it first on the menu in its own section until midnight, India time |
| 96 | Large orders with notice | Orders of ₹3,000 or more, or 15 dishes or more, must be booked at least 2 hours ahead; checkout hides "as soon as possible" for them and offers only those times |
| 97 | Price change history | Every change to a dish's price is logged and listed for admins on the restaurant page; ordering again tells the customer which dishes cost more than last time |
| 98 | Agent breaks | An online agent without a delivery takes a 15 or 30 minute break; they are offered no orders until it ends or they end it, an order offered to them moves on, and admins see who is on a break |
| 99 | Agent tips summary | An agent's weekly earnings are split into trip pay, tips, rush hour pay, rain and late night fees, and goal bonuses, with how many customers tipped and the average tip |
| 100 | Saved review replies | A restaurant owner keeps up to 10 saved replies, with {name} for the customer's first name, and fills a reply to a review with one tap |
| 101 | Favourite dishes | A customer hearts dishes on a menu, up to 50, and finds them on the home page under Your favourite dishes, with Add buttons |
| 102 | Quiet-hours deals | A restaurant's deal can run only between two times of day, for its quiet hours; it comes off only then, and customers see the hours and whether it is on now |
| 103 | End-of-day summary | At 11:30 pm India time, admins get one note on the day: orders, sales, deliveries, cancellations, late orders and help requests |
| 104 | Your year on Tomato | Customers see their year so far on their account page: orders, places, money spent and saved, their favourite restaurant and dish of the year |
| 105 | Announcements | Admins send one message to every active delivery agent or every restaurant login, which arrives in their notification bell, and see what was sent |
| 106 | Pause a city | Admins stop new deliveries in a city for 1 to 6 hours with a reason, such as heavy rain; customers there see it, and pickup and later bookings still work |
| 107 | Stamp cards | A restaurant owner gives money off every 3rd to 10th order from the same customer; customers see their stamps on the restaurant page and the reward at checkout |
| 108 | Report a review | A restaurant owner asks Tomato to hide an unfair review with a reason; an admin hides it or keeps it, and the owner is told |
| 109 | Hide a restaurant | A customer hides a restaurant they are not interested in from their home page; it still shows when searched for, and can be shown again from its page or Account |
| 110 | Rate the help | Once support closes a help request, the customer rates the help from 1 to 5 stars; admins see the average for each person who closed requests, and the low ratings |
| 111 | Agents waiting at the counter | The agent taps "I'm at the restaurant", the kitchen is told and sees since when they are waiting, and restaurants where agents often wait 10 minutes or more get a warning |
| 112 | A note from the kitchen | While an order is on its way, the restaurant sends the customer up to 3 short notes, such as a swapped drink; the customer is told and sees them on the order |
| 113 | Gift Tomato Gold | A gift card can carry 90 days of Tomato Gold instead of money; redeeming it extends the friend's Gold |
| 114 | Spice level | On dishes the owner marks, the customer chooses mild, medium or hot; the kitchen, the order and Order again keep it |
| 115 | Price drop alerts | Customers who saved a dish as a favourite hear when it gets cheaper, at most once a day for each dish |
| 116 | Wrong map pin | On the way to the customer, the agent reports a wrong pin; the customer is told and the saved address asks them to move it |
| 117 | Monthly food budget | The customer sets how much to spend a month, sees what they spent so far, and checkout warns when an order goes over |
| 118 | Repeat customers | Each kitchen order card says "4th order from Riya" or "Omar's first order from you" |
| 119 | Recently viewed | Home shows the restaurants opened on this device, newest first; the list is cleared at logout |
| 120 | Search past orders | Orders has a search box that finds orders by restaurant, dish or order number |
| 121 | Agent compliments | With a 4 or 5 star delivery rating, customers tap what the agent did well; agents see the counts for 90 days |
| 122 | Notes about customers | Admins and support keep private notes on a customer, such as "prefers calls in Hindi"; customers never see them |
| 123 | Restaurant questions and answers | The owner answers up to 8 common questions, shown under "Good to know" on the restaurant page |
| 124 | Minimum order | An owner sets the smallest food total they deliver; the cart and checkout say how much more to add |
| 125 | Wallet statement | Customers download every wallet entry, with the balance after each, as a spreadsheet file |
| 126 | Pickup ratings | Agents rate how ready and well packed an order was; the restaurant sees the average in Insights |
| 127 | Booked order reminder | When a booked order is due to start, the customer is told along with the kitchen |
| 128 | Customer dish photos | Customers say which dish each review photo shows; the menu shows those photos with the dish |
| 129 | Back-in-stock alerts | Customers ask to hear when a sold-out dish is back, and are told once when it is |
| 130 | Auto-accept | An owner lets every order be accepted at once with a set cooking time |
| 131 | Cancellation reasons | Customers may say why they cancel; the restaurant sees the reasons in Insights |
| 132 | Closing soon | Restaurant cards say "Closes in N min" in the last half hour before closing |
| 133 | We miss you coupons | Admins send a coupon once to customers who have not ordered for 30, 60 or 90 days |
| 134 | Kitchen delay notice | When the kitchen adds cooking time, the customer is told how many minutes |
| 135 | Prep list | The kitchen sees every dish today's booked orders need, added up |
| 136 | Edit your review | Customers can change their food stars and words for a day after rating |
| 137 | Jain dishes | Restaurants mark veg dishes as Jain; menus show it and dish search can find them |
| 138 | Usual tip | Checkout starts with the tip the customer gave last time |
| Extra | A demo payment page for when there are no Razorpay keys | An order is placed only after the demo payment succeeds |

## Not included

- Live payments: Razorpay is used in Test Mode. Without keys, paying online opens a demo payment page.
- Order updates by SMS or email. Notifications appear in the app and the browser.
