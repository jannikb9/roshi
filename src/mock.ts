/**
 * Sample data for a plain browser: an invented online shop's board as it might look mid-week, and what the running and waiting
 * tasks will report as they go (see `tick` in store.ts). Nothing here is measured.
 */
import type { Area, Emit, Evidence, Item, Space, Task } from "./types";

const MIN = 60_000;
const HOUR = 60 * MIN;
const start = Date.now();

export const spaces: Space[] = [
  { id: "checkout", name: "Checkout", question: "Why do shoppers leave with a full cart?", color: "blue" },
  { id: "accounts", name: "Creating an account", question: "What happens between signing up and a first order?", color: "purple" },
  { id: "returns", name: "Returns", question: "Can people send something back without help?", color: "amber" },
  { id: "search", name: "Search", question: "Do shoppers find what they came for?", color: "gray" },
];

const sources = {
  recordings: { name: "Session recordings", icon: "video", color: "pink" },
  analytics: { name: "Analytics", icon: "chart", color: "green" },
  product: { name: "Product walkthrough", icon: "pointer", color: "purple" },
} as const;

const area = (spaceId: string, source: keyof typeof sources): Area => ({ id: `${spaceId}-${source}`, spaceId, ...sources[source] });

export const areas: Area[] = [
  area("checkout", "recordings"),
  area("checkout", "analytics"),
  area("checkout", "product"),
  area("accounts", "recordings"),
  area("accounts", "analytics"),
  area("returns", "product"),
  area("returns", "recordings"),
  area("search", "analytics"),
  area("search", "product"),
];

const session = (who: string, time: string, detail: string): Evidence => ({
  kind: "session",
  label: `${who} · ${time}`,
  detail,
});
const step = (label: string, detail?: string): Evidence => ({ kind: "step", label, detail });
const chart = (label: string, bars: number[], highlight?: number): Evidence => ({ kind: "chart", label, bars, highlight });

const task = (
  id: string,
  areaId: string,
  title: string,
  runner: "claude" | "haiku",
  status: Task["status"],
  [done, total, unit]: [number, number, string],
  emits: Emit[] = [],
): Omit<Task, "spaceId"> & { areaId: string } => ({ id, areaId, title, runner, status, done, total, unit, emits });

const sampleTasks = [
  // Checkout
  task("t1", "checkout-recordings", "Watch first-time shoppers check out", "claude", "done", [31, 31, "sessions"]),
  task("t2", "checkout-recordings", "Watch sessions that leave at the delivery step", "claude", "running", [22, 40, "sessions"], [
    { at: 24, bump: "i1" },
    {
      at: 29,
      item: {
        kind: "problem",
        severity: "medium",
        title: "Going back from payment clears the gift message",
        body: "Four shoppers wrote a gift message, went on to payment and came back to change something. The message field was empty. Two typed it again, two ordered without it.",
        seen: 4,
        of: "of 29 sessions",
        evidence: [
          session("New visitor, phone", "03:41", "Writes two lines, goes to payment and back. The field is empty. Types it again."),
          session("Returning visitor, laptop", "01:58", "Goes back to change the address, then orders without the message."),
        ],
      },
    },
    { at: 34, bump: "i2" },
  ]),
  task("t3", "checkout-analytics", "Compare completed checkouts by weekday", "haiku", "done", [6, 6, "charts"]),
  task("t4", "checkout-analytics", "Break down the checkout funnel by payment method", "claude", "queued", [0, 8, "charts"], [
    {
      at: 5,
      item: {
        kind: "finding",
        title: "Checkouts with a wallet are completed far more often than with a card",
        body: "Over the last 28 days, 84% of checkouts that chose a wallet were completed. For cards it is 61%, for bank transfer 47%. Cards are 58% of all attempts.",
        stat: { value: "84%", label: "of wallet checkouts finish, 61% with a card" },
        seen: 1,
        evidence: [chart("Completed checkouts by payment method, last 28 days (wallet, card, transfer, voucher)", [84, 61, 47, 79], 0)],
      },
    },
  ]),
  task("t5", "checkout-product", "Place 12 orders with different carts", "claude", "running", [7, 12, "orders"], [
    {
      at: 9,
      item: {
        kind: "problem",
        severity: "low",
        title: "The expired-voucher message is gone after two seconds",
        body: "Entering an expired voucher shows “This code has expired” for about two seconds. The field then returns to its empty state with nothing else on the page saying what happened.",
        seen: 1,
        of: "of 12 orders",
        evidence: [
          step("Enter `SPRING10` in the voucher field"),
          step("A message appears at the bottom right", "Gone 2.1 s later, measured over three tries."),
          step("The field is empty again", "No message and no code."),
        ],
      },
    },
  ]),
  task("t6", "checkout-product", "Check out on a slow connection", "claude", "queued", [0, 6, "flows"], [
    {
      at: 4,
      item: {
        kind: "problem",
        severity: "medium",
        title: "A dropped connection during payment leaves the spinner running",
        body: "With the connection cut 3 s after pressing Pay, the spinner kept turning for the 5 minutes I waited. The request had failed after 30 s. Reloading the page showed the cart, with no word on the payment.",
        seen: 2,
        of: "of 6 flows",
        evidence: [step("Press Pay on Slow 3G"), step("Go offline after 3 s"), step("Spinner still turning at 5 min", "Network tab: POST /orders failed at 00:30.")],
      },
    },
  ]),
  // Creating an account
  task("t7", "accounts-recordings", "Watch first visits after signing up", "claude", "done", [25, 25, "sessions"]),
  task("t8", "accounts-recordings", "Watch people who sign up and never order", "claude", "queued", [0, 20, "sessions"], [
    {
      at: 7,
      item: {
        kind: "finding",
        title: "New accounts land on an empty order list and leave",
        body: "In 13 of the first 14 sessions the person saw an empty order list after signing up and closed the page within 20 seconds. None of them came back the same day.",
        stat: { value: "18 s", label: "median first visit after signing up" },
        seen: 13,
        of: "of 14 sessions",
        evidence: [session("New account, phone", "00:17", "Sees the empty list, scrolls once, closes the page.")],
      },
    },
  ]),
  task("t9", "accounts-analytics", "Track confirmed sign-ups over eight weeks", "haiku", "done", [4, 4, "charts"]),
  task("t10", "accounts-analytics", "Segment accounts without an order by device", "haiku", "queued", [0, 5, "charts"], [
    {
      at: 3,
      item: {
        kind: "finding",
        title: "Accounts without an order are spread evenly across devices",
        body: "19% of accounts made on a phone and 20% of those made on a computer have no order after 14 days. The browser shows no difference either.",
        stat: { value: "19 / 20%", label: "never order, phone and computer" },
        seen: 1,
        evidence: [chart("Accounts with no order after 14 days (phone, computer)", [19, 20])],
      },
    },
  ]),
  // Returns
  task("t11", "returns-product", "Return 20 items from start to finish", "claude", "done", [20, 20, "returns"]),
  task("t12", "returns-recordings", "Watch people looking for the return label", "claude", "done", [15, 15, "sessions"]),
  // Search
  task("t13", "search-analytics", "Chart searches that show no results", "haiku", "queued", [0, 4, "charts"], [
    {
      at: 3,
      item: {
        kind: "finding",
        title: "Most searches without results are for a colour",
        body: "Of searches in the last 28 days that showed nothing, 71% had a colour in them. 22% were a brand the shop doesn't carry.",
        stat: { value: "71%", label: "of empty searches name a colour" },
        seen: 1,
        evidence: [chart("Searches without results, % (colour, brand, other)", [71, 22, 7], 0)],
      },
    },
  ]),
  task("t14", "search-product", "Search for 9 products by what they look like", "claude", "queued", [0, 9, "searches"]),
];

export const tasks: Task[] = sampleTasks.map((task) => ({ ...task, spaceId: areas.find((a) => a.id === task.areaId)!.spaceId }));

type Seed = Omit<Item, "state" | "unread" | "thread" | "at"> & { ago: number; state?: Item["state"]; unread?: boolean };

const seeds: Seed[] = [
  {
    id: "i1",
    kind: "problem",
    severity: "high",
    areaId: "checkout-recordings",
    taskId: "t1",
    title: "Continue stays disabled when the address is filled in by the browser",
    body: "When the browser filled in the address, every field looked complete and Continue stayed disabled. Seven of the nine shoppers left, two typed a letter into a field by hand and could go on.",
    seen: 9,
    of: "of 31 sessions",
    ago: 26 * HOUR,
    evidence: [
      session("New visitor, phone", "02:14", "Accepts the suggested address. Taps the disabled Continue three times, then closes the tab."),
      session("New visitor, laptop", "05:02", "Opens the help page, searches “can't continue”, leaves."),
      session("Returning visitor, laptop", "01:36", "Edits the postcode by hand, after which Continue works."),
    ],
  },
  {
    id: "i2",
    kind: "problem",
    severity: "medium",
    areaId: "checkout-recordings",
    taskId: "t1",
    title: "The delivery cost first shows on the last step",
    body: "The cart and the first two steps show the total without delivery. On the last step it went up by 6.90. Six shoppers went back to the cart from there, and four of them left.",
    seen: 6,
    of: "of 31 sessions",
    ago: 25 * HOUR,
    evidence: [
      session("New visitor, phone", "03:20", "Sees the new total, returns to the cart, removes an item, leaves."),
      session("New visitor, laptop", "02:47", "Goes back twice to look for the cost, then orders."),
    ],
  },
  {
    id: "i3",
    kind: "finding",
    areaId: "checkout-recordings",
    taskId: "t1",
    title: "Most first-time shoppers check out as a guest",
    body: "21 of 31 shoppers chose to go on without an account. Ten made one. Nobody opened the list of what an account is for.",
    stat: { value: "68%", label: "check out as a guest" },
    seen: 21,
    of: "of 31 sessions",
    ago: 25 * HOUR,
    unread: false,
    evidence: [session("New visitor, phone", "00:48", "Picks “Continue as guest” straight away.")],
  },
  {
    id: "i4",
    kind: "problem",
    severity: "medium",
    areaId: "checkout-analytics",
    taskId: "t3",
    title: "A third of first-time shoppers leave at payment",
    body: "Among first-time shoppers in the last 28 days, 31% of those who reach payment don't order the same day. For people who ordered before it is 6%.",
    seen: 1,
    ago: 20 * HOUR,
    evidence: [chart("First checkout funnel, last 28 days (cart, address, payment, ordered)", [100, 88, 81, 56], 3)],
  },
  {
    id: "i5",
    kind: "finding",
    areaId: "checkout-analytics",
    taskId: "t3",
    title: "Fewest checkouts are completed on Mondays",
    body: "Completion from cart to order is 14 points lower on Mondays than the Tuesday to Friday average. Monday also has the most carts, about 1.8 times a typical weekday.",
    stat: { value: "−14 pts", label: "completion on Mondays vs. other weekdays" },
    seen: 1,
    ago: 20 * HOUR,
    unread: false,
    evidence: [chart("Completed checkouts by weekday, % (Mon to Sun)", [58, 73, 72, 71, 72, 66, 64], 0)],
  },
  {
    id: "i6",
    kind: "finding",
    areaId: "checkout-analytics",
    taskId: "t3",
    title: "People who order twice in their first month stay far more often",
    body: "Of people who first ordered in September, 64% of those with a second order within 30 days were active in week eight. Of the others, 28% were.",
    stat: { value: "2.3×", label: "active in week 8 with a second order in month 1" },
    seen: 1,
    ago: 19 * HOUR,
    state: "resolved",
    unread: false,
    evidence: [chart("Active in week 8, % (two orders in month 1, one order)", [64, 28], 0)],
  },
  {
    id: "i7",
    kind: "problem",
    severity: "high",
    areaId: "checkout-product",
    taskId: "t5",
    title: "A cart with 60 items shows nothing for 40 seconds after Pay",
    body: "After pressing Pay with 60 items in the cart the page looked as it did before. The confirmation appeared 38 to 43 seconds later, over three runs. There was no spinner or progress text in between.",
    seen: 3,
    of: "of 3 runs",
    ago: 52 * MIN,
    evidence: [
      step("Press Pay with 60 items in the cart"),
      step("The page looks as it did before", "No spinner or progress, and Pay can be pressed again."),
      step("The confirmation appears after 38 s, 41 s and 43 s", "A cart with 5 items took 2 s."),
    ],
  },
  {
    id: "i8",
    kind: "problem",
    severity: "high",
    areaId: "accounts-recordings",
    taskId: "t7",
    title: "The confirmation link opens the sign-in page without saying it worked",
    body: "Eight people opened the link in their confirmation email and landed on an empty sign-in page. Five of them signed up a second time with the same address and were told it was taken.",
    seen: 8,
    of: "of 25 sessions",
    ago: 30 * HOUR,
    evidence: [
      session("New account, phone", "01:12", "Opens the link, sees the sign-in page, taps “Create account”."),
      session("New account, laptop", "02:05", "Returns to the email and opens the link four times."),
    ],
  },
  {
    id: "i9",
    kind: "finding",
    areaId: "accounts-recordings",
    taskId: "t7",
    title: "People read the first welcome card and skip the other four",
    body: "The first card stayed on screen for 11 seconds on average. 19 of 25 people then chose Skip. The six who went through all five cards spent 4 seconds or less on each of the rest.",
    stat: { value: "11 s", label: "on the first card, then Skip (19 of 25)" },
    seen: 19,
    of: "of 25 sessions",
    ago: 30 * HOUR,
    evidence: [session("New account, phone", "00:31", "Reads card 1, taps Skip.")],
  },
  {
    id: "i10",
    kind: "problem",
    severity: "medium",
    areaId: "accounts-analytics",
    taskId: "t9",
    title: "Accounts that never order rose from 12% to 19%",
    body: "The share of new accounts without an order 14 days later was 12% for the first of the eight weeks and 19% for the last. The number of sign-ups was flat.",
    seen: 1,
    ago: 8 * HOUR,
    evidence: [chart("No order after 14 days, % by week of signing up", [12, 12, 13, 12, 14, 16, 18, 19], 7)],
  },
  {
    id: "i11",
    kind: "finding",
    areaId: "accounts-analytics",
    taskId: "t9",
    title: "Four in ten people confirm their email within the hour",
    body: "41% of confirmation emails are used within 60 minutes of being sent and 63% within a day. After three days it is under 1% a day.",
    stat: { value: "41%", label: "confirm within one hour" },
    seen: 1,
    ago: 8 * HOUR,
    unread: false,
    evidence: [chart("Confirmed so far, % (1h, 6h, 1d, 3d, 7d, 14d)", [41, 55, 63, 70, 72, 73], 0)],
  },
  {
    id: "i12",
    kind: "problem",
    severity: "medium",
    areaId: "returns-product",
    taskId: "t11",
    title: "Photos of a damaged item are shown sideways",
    body: "6 of 6 photos taken with the phone held in landscape appear rotated 90° in the return's details. Portrait photos were upright.",
    seen: 6,
    of: "of 20 returns",
    ago: 3 * HOUR,
    evidence: [step("Start a return, take the photo in landscape"), step("Open the return's details", "The photo is rotated 90° clockwise. EXIF orientation is 6.")],
  },
  {
    id: "i13",
    kind: "finding",
    areaId: "returns-recordings",
    taskId: "t12",
    title: "People look for the return label in their email first",
    body: "In 12 of 15 sessions the person arrived from the order confirmation email, and opened it again before finding the label in their account. The help page was used twice.",
    stat: { value: "12 of 15", label: "start from the confirmation email" },
    seen: 12,
    of: "of 15 sessions",
    ago: 2 * HOUR,
    evidence: [session("Returning visitor, phone", "04:26", "Goes between the email and the order page six times.")],
  },
  {
    id: "i14",
    kind: "problem",
    severity: "low",
    areaId: "returns-recordings",
    taskId: "t12",
    title: "The return label is cropped in the preview",
    body: "The right edge of the label is cut off in the 280 px wide preview. Three people resized the browser window while looking at it.",
    seen: 3,
    of: "of 15 sessions",
    ago: 2 * HOUR,
    state: "dismissed",
    unread: false,
    evidence: [session("Returning visitor, laptop", "02:40", "Widens the window twice while the label is on screen.")],
  },
];

export const items: Item[] = seeds.map(({ ago, state, unread, ...seed }) => ({
  ...seed,
  state: state ?? "open",
  unread: unread ?? ago < 4 * HOUR,
  at: start - ago,
  thread: [],
}));
