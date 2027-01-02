/**
 * Sample data for a plain browser: an invented online shop's board as it might look mid-week, and what the running and waiting
 * tasks will report as they go (see `tick` in store.ts). Nothing here is measured.
 */
import { timesAround } from "./lib/schedule";
import { runState } from "./lib/utils";
import type { Board, Sample } from "./lib/api";
import type { ActionItem, Area, AvailableUpdate, Counts, DownloadProgress, Due, DueOrder, PickedBoard, Replacement, Revision, Settings, Emit, Evidence, Item, Run, Space, Status, Suggestion, Task, Team, TeamLabel, Workspace } from "./types";

const MIN = 60_000;
const HOUR = 60 * MIN;
const start = Date.now();

export const spaces: Space[] = [
  { id: "checkout", name: "Checkout", question: "Why do shoppers leave with a full cart?", color: "blue", x: null, y: null },
  { id: "accounts", name: "Creating an account", question: "What happens between signing up and a first order?", color: "purple", x: null, y: null },
  { id: "returns", name: "Returns", question: "Can people send something back without help?", color: "amber", x: null, y: null },
  { id: "search", name: "Search", question: "Do shoppers find what they came for?", color: "gray", x: null, y: null },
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
): Omit<Task, "spaceId" | "message" | "schedule" | "disabled" | "noSuggestions"> & { areaId: string } => ({ id, areaId, title, runner, status, done, total, unit, emits });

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

// Two have no agent prompt, and two have a schedule.
export const tasks: Task[] = sampleTasks.map((task) => ({
  ...task,
  spaceId: areas.find((a) => a.id === task.areaId)!.spaceId,
  agentPrompt: ["t13", "t14"].includes(task.id) ? "" : `Sample prompt: ${task.title.toLowerCase()}.`,
  message: task.id === "t11" ? "Only orders with **two or more items** this time." : "",
  schedule: task.id === "t9" ? { days: [7], times: ["09:00"] } : task.id === "t3" ? { days: [1, 2, 3, 4, 5, 6, 7], times: ["08:00", "18:00"] } : null,
  disabled: false,
  noSuggestions: false,
}));

/** The model each runner of the sample uses. */
export const modelOf = { claude: "claude-opus-5-5", haiku: "claude-haiku-5-5" } as const;

const run = (id: string, taskId: string, startedAgo: number, took: number | null, result = "", artifacts: string[] = [], suggestions: Suggestion[] = [], memory: string | null = null): Run => ({
  id,
  taskId,
  model: modelOf[tasks.find((t) => t.id === taskId)!.runner!],
  message: id === "r7" ? "Look at how they get to the label, not at what they do with it." : "",
  result,
  startedAt: start - startedAgo,
  completedAt: took === null ? null : start - startedAgo + took,
  // One is still to review.
  reviewedAt: took === null || id === "r7" ? null : start - startedAgo + took,
  useful: ["r2", "r5"].includes(id),
  memory,
  artifacts,
  suggestions,
});

/** The latest first. */
export const runs: Run[] = [
  run("r9", "t2", 35 * MIN, null),
  run("r8", "t5", 54 * MIN, null),
  run("r7", "t12", 3 * HOUR, 48 * MIN, "**12 of 15** people looked for the return label in the order confirmation email before their account.\n\n- The help page was opened twice.\n- Three people resized the window to read the label.", [], [
    { id: "s4", title: "Link to the return label from the order confirmation email", description: "12 of 15 people went to that email first.", priority: 3 },
  ], "People already watched: P1 to P15. Start at P16.\n\nThe return label page is at `/returns/label`."),
  run("r6", "t11", 5 * HOUR, 72 * MIN, "All 20 returns were registered. Photos taken on a phone show sideways in 6 of them.", [], [], "Orders already returned: 1001 to 1020."),
  run("r5", "t9", 9 * HOUR, 4 * MIN, "Accounts that never order rose from **12%** to **19%** over eight weeks."),
  run("r4", "t7", 18 * HOUR, 55 * MIN, "In 8 of 25 sessions the confirmation link opened the sign-in page without saying that it had worked."),
  run("r3", "t3", 21 * HOUR, 3 * MIN, "Fewest checkouts are completed on Mondays: 14 points below the other weekdays.", ["weekdays.html"]),
  run("r2", "t1", 27 * HOUR, 64 * MIN, "## What 31 first checkouts look like\n\n1. **Continue stays disabled** when the browser fills in the address: 9 of 31.\n2. **The delivery cost** first shows on the last step: 6 of 31.\n3. 68% check out as a guest.\n\n| Session | Time to pay | What slowed them down |\n|---|--:|---|\n| [A: UK, 3 items](https://example.com) | ~2 min | Address, **delivery cost** |\n| B: Australia, on a phone | ~11 min, 7 of them idle | ~~Login~~ Continue stayed disabled |\n\n- [x] Watched on a computer\n- [ ] Watched on a phone\n\n---\n\nThe microsite has each step with its numbers.", ["checkout.html", "method.html"], [
    { id: "s1", title: "Enable Continue when the browser fills in the address", description: "Continue stays disabled although every field is complete.\n\n- Seen in **9 of 31** sessions\n- Seven of the nine left", priority: 1 },
    { id: "s2", title: "Show the delivery cost before the last step", description: "6 of 31 shoppers went back to the cart when they saw it.", priority: 2 },
    { id: "s3", title: "Say on the first step that no account is needed", description: "", priority: 0 },
  ]),
  run("r1", "t1", 50 * HOUR, 41 * MIN, "Only 11 sessions matched. Too few to say anything, so the date range was widened for the next run."),
];

export const actionItems: ActionItem[] = [
  { ...runs.find((r) => r.id === "r2")!.suggestions[0], id: "a1", suggestionId: "s1", createdAt: start - 25 * HOUR, startedAt: null, doneAt: null, ticket: { name: "SHOP-87", url: "https://linear.app" }, labels: [{ id: "bug", name: "Bug", color: "#EB5757" }] },
  { id: "a2", suggestionId: null, title: "Ask support how often carts come up", description: "", priority: 4, createdAt: start - 20 * HOUR, startedAt: start - 2 * HOUR, doneAt: null, ticket: null, labels: [] },
  { id: "a3", suggestionId: null, title: "Widen the date range of the recordings", description: "", priority: 3, createdAt: start - 49 * HOUR, startedAt: null, doneAt: start - 28 * HOUR, ticket: null, labels: [] },
];

export const teams: Team[] = [
  { id: "shop", name: "Shop" },
  { id: "platform", name: "Platform" },
];

/** Each team's, in Linear's order. */
export const statuses: (Status & { teamId: string })[] = [
  { id: "shop-triage", name: "Triage", teamId: "shop" },
  { id: "shop-backlog", name: "Backlog", teamId: "shop" },
  { id: "shop-ready", name: "Ready for implementation", teamId: "shop" },
  { id: "shop-doing", name: "In progress", teamId: "shop" },
  { id: "platform-backlog", name: "Backlog", teamId: "platform" },
  { id: "platform-todo", name: "To do", teamId: "platform" },
];

const areaLabels = { id: "area", name: "Area", single: true };
/** The workspace's labels, and those that only one team has. */
export const labels: (TeamLabel & { teamId?: string })[] = [
  { id: "bug", name: "Bug", color: "#EB5757", group: null },
  { id: "improvement", name: "Improvement", color: "#4EA7FC", group: null },
  { id: "incident", name: "Incident", color: "#F2994A", group: null, teamId: "platform" },
  { id: "research", name: "Research", color: "#BB87FC", group: null, teamId: "shop" },
  { id: "cart", name: "Cart", color: "#26B5CE", group: areaLabels, teamId: "shop" },
  { id: "payment", name: "Payment", color: "#4CB782", group: areaLabels, teamId: "shop" },
];

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:16px/1.5 system-ui;margin:0;color:#1f2328}main{max-width:640px;margin:auto;padding:40px 24px}h1{font-size:28px}.bar{height:24px;margin:4px 0 14px;border-radius:4px;background:#0969da;transition:width .6s}</style><main><h1>${title}</h1>${body}</main>`;

/** What's in the sample's artifacts, by name. */
export const artifacts: Record<string, string> = {
  "checkout.html": page(
    "31 first checkouts",
    `<p>How many shoppers reach each step.</p><div id="steps"></div><script>for (const [step, n] of [["Cart", 31], ["Address", 29], ["Delivery", 20], ["Payment", 14]]) { const label = document.createElement("div"); label.textContent = step + ": " + n; const bar = document.createElement("div"); bar.className = "bar"; bar.style.width = (n / 31) * 100 + "%"; steps.append(label, bar); }</script>`,
  ),
  "method.html": page("How the sessions were picked", "<p>First-time visitors who put something in the cart in the last two weeks, 31 in all.</p>"),
  "weekdays.html": page("Checkouts by weekday", "<p>Completed checkouts, Monday against the other weekdays.</p><div>Monday: 47%</div><div class='bar' style='width:47%'></div><div>Other weekdays: 61%</div><div class='bar' style='width:61%'></div>"),
};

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

export const settings: Settings = { runLimit: 5, runExpiryMinutes: 240, agent: null };
let dueOrder: DueOrder = "smart";
/** The due tasks as you arranged them. Those it doesn't have come after. */
let arranged: string[] = [];
const DAY = 24 * HOUR;
/** Since when a task has its schedule or is enabled again, for those where that was here: the times before don't count. */
const scheduledAt: Record<string, number> = {};
export const scheduled = (id: string) => void (scheduledAt[id] = Date.now());

/** Roshi's order of what's due, on the sample, as the app has it. */
export function due({ tasks, runs, actionItems }: { tasks: Task[]; runs: Run[]; actionItems: ActionItem[] }, order = dueOrder): Due {
  dueOrder = order;
  const now = Date.now();
  const isOpen = (r: Run) => ["running", "review"].includes(runState(r, settings.runExpiryMinutes, now));
  const timed = new Set(tasks.filter((t) => t.schedule).map((t) => t.id));
  const ready = tasks
    .filter((t) => !t.disabled && !runs.some((r) => r.taskId === t.id && (t.schedule ? runState(r, settings.runExpiryMinutes, now) === "running" : isOpen(r))))
    .map((t) => {
      const own = runs.filter((r) => r.taskId === t.id);
      const items = actionItems.filter((a) => own.some((r) => r.suggestions.some((s) => s.id === a.suggestionId)));
      const lastRunAt = own.length ? Math.max(...own.map((r) => r.startedAt)) : null;
      const since = lastRunAt ?? start - 3 * DAY;
      const value = 1 + items.reduce((sum, a) => sum + 0.5 ** ((now - a.createdAt) / (14 * DAY)), 0);
      const position = arranged.indexOf(t.id);
      return {
        due: { taskId: t.id, runs: own.length, lastRunAt, actionItems: items.length, reports: own.filter((r) => r.completedAt !== null).length, useful: own.filter((r) => r.useful).length, explores: false },
        worth: value * (now - since),
        neglect: [own.length > 0 ? 1 : 0, since] as const,
        position: position < 0 ? Infinity : position,
      };
    });
  type One = (typeof ready)[number];
  const all = ready.filter((one) => !timed.has(one.due.taskId));
  const scheduled = ready
    .filter((one) => timed.has(one.due.taskId))
    .map((one) => {
      const { taskId } = one.due;
      const { last, next } = timesAround(tasks.find((t) => t.id === taskId)!.schedule!, now);
      const settled = Math.max(scheduledAt[taskId] ?? 0, ...runs.filter((r) => r.taskId === taskId && r.completedAt !== null).map((r) => r.startedAt));
      return { ...one.due, due: last > settled, at: last > settled ? last : next };
    })
    .sort((a, b) => Number(b.due) - Number(a.due) || a.at - b.at);
  const queued = runs.filter((r) => !timed.has(r.taskId));
  const ranLongestAgo = (a: One, b: One) => a.neglect[0] - b.neglect[0] || a.neglect[1] - b.neglect[1];
  const by: Record<DueOrder, (a: One, b: One) => number> = {
    smart: (a, b) => b.worth - a.worth,
    manual: (a, b) => a.position - b.position,
    "most-action-items": (a, b) => b.due.actionItems - a.due.actionItems || ranLongestAgo(a, b),
    "least-run": (a, b) => a.due.runs - b.due.runs || ranLongestAgo(a, b),
    "most-run": (a, b) => b.due.runs - a.due.runs || ranLongestAgo(a, b),
  };
  all.sort(by[order]);
  if (order === "smart" && queued.length % 5 === 4 && all.length) {
    const first = all.reduce((a, b) => (ranLongestAgo(b, a) < 0 ? b : a));
    all.splice(all.indexOf(first), 1);
    all.unshift({ ...first, due: { ...first.due, explores: true } });
  }
  const open = queued.filter(isOpen).length;
  return { scheduled, order, slots: Math.max(0, Math.min(settings.runLimit - open, all.length)), open, tasks: all.map((one) => one.due) };
}

export function arrangeDue(ids: string[]) {
  arranged = ids;
}

/** Stands in for revision.rs: whole boards, kept until the page reloads. */
interface Saved {
  name: string;
  savedAt: number;
  board: Board;
}
let saved: (Saved & { id: string; automatic: boolean })[] = [];
let picked: Saved | null = null;
let savedCount = 0;

const copy = ({ spaces, areas, tasks, runs, actionItems, notes, settings }: Board): Board => structuredClone({ spaces, areas, tasks, runs, actionItems, notes, settings });
const counts = (b: Board): Counts => ({
  spaces: b.spaces.length,
  groups: b.areas.length,
  tasks: b.tasks.length,
  runs: b.runs.length,
  artifacts: b.runs.reduce((n, r) => n + r.artifacts.length, 0),
  actionItems: b.actionItems.length,
  notes: b.notes.length,
});

/** The board once `next` replaced it: runs in progress stay if their tasks do. */
function replaced(next: Board, now: Board): Board {
  const staying = now.runs.filter((r) => r.completedAt === null && next.tasks.some((t) => t.id === r.taskId));
  const others = next.runs.filter((r) => !staying.some((s) => s.id === r.id) && (r.completedAt !== null || !now.runs.some((n) => n.id === r.id)));
  return { ...copy(next), runs: [...staying, ...others], settings: now.settings };
}

function preview({ name, savedAt, board }: Saved, now: Board): Replacement {
  const after = replaced(board, now);
  const running = now.runs.filter((r) => runState(r, now.settings.runExpiryMinutes) === "running");
  const titles = (stays: boolean) => running.filter((r) => after.runs.some((a) => a.id === r.id) === stays).map((r) => now.tasks.find((t) => t.id === r.taskId)!.title);
  return { name, savedAt, now: counts(now), after: counts(after), kept: titles(true), lost: titles(false) };
}

function keep(name: string, automatic: boolean, board: Board) {
  saved = [{ id: `rev${++savedCount}`, name, savedAt: Date.now(), automatic, board: copy(board) }, ...saved];
}

function revision(id: string) {
  const found = saved.find((r) => r.id === id);
  if (!found) throw "That revision is gone";
  return found;
}

export const revisions = (): Revision[] => saved.map(({ id, name, savedAt, automatic, board }) => ({ id, name, createdAt: savedAt, automatic, counts: counts(board) }));
export const saveRevision = (name: string, board: Board) => keep(name, false, board);
export const deleteRevision = (id: string) => void (saved = saved.filter((r) => r.id !== id));
export const previewRestore = (id: string, now: Board) => preview(revision(id), now);

export function restoreRevision(id: string, now: Board): Board {
  const { name, board } = revision(id);
  keep(`Before restoring “${name}”`, true, now);
  return replaced(board, now);
}

export function exportBoard(name: string, now: Board): string {
  const board = { ...copy(now), runs: now.runs.filter((r) => r.completedAt !== null), settings: undefined };
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ app: "roshi-sample", savedAt: Date.now(), board })]));
  link.download = `${name}.roshi`;
  link.click();
  URL.revokeObjectURL(link.href);
  return link.download;
}

export async function pickBoard(): Promise<PickedBoard | null> {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".roshi";
  const file = await new Promise<File | undefined>((done) => {
    input.onchange = () => done(input.files?.[0]);
    input.oncancel = () => done(undefined);
    input.click();
  });
  if (!file) return null;
  const text = await file.text();
  try {
    const { app, savedAt, board } = JSON.parse(text);
    if (app !== "roshi-sample") throw "";
    picked = { name: file.name.replace(/\.roshi$/, ""), savedAt, board: { notes: [], ...board } };
  } catch {
    throw `“${file.name}” isn't a board that this sample exported.`;
  }
  return { path: file.name, name: picked.name, savedAt: picked.savedAt, counts: counts(picked.board) };
}

export const previewImport = (now: Board) => preview(picked!, now);

export function importBoard(now: Board): Board {
  if (!picked) throw "No file was picked";
  keep(`Before importing “${picked.name}”`, true, now);
  return replaced(picked.board, now);
}

/** Stands in for workspace.rs. The board of the one that's open is in the store, and those of the others wait here. */
interface Closed {
  board: Sample;
  dueOrder: DueOrder;
  arranged: string[];
  saved: typeof saved;
}
let names = [
  { id: "1", name: "Online shop" },
  { id: "2", name: "Mobile app" },
];
let named = names.length;
const empty = (): Closed => ({ board: { spaces: [], areas: [], tasks: [], runs: [], actionItems: [], notes: [], items: [], settings: { runLimit: 5, runExpiryMinutes: 240, agent: null } }, dueOrder: "smart", arranged: [], saved: [] });
const closed: Record<string, Closed> = {
  2: {
    ...empty(),
    board: {
      ...empty().board,
      spaces: [{ id: "start", name: "First start", question: "What do people do in their first minute?", color: "green", x: null, y: null }],
      tasks: ["Watch ten first starts", "Compare the reviews of the last two versions"].map((title, i) => ({ id: `m${i + 1}`, spaceId: "start", areaId: null, title, notes: "", agentPrompt: "Look at them one by one, and write down what you see.", message: "", schedule: null, disabled: false, noSuggestions: false, status: "new", done: 0, total: 0, unit: "", emits: [] })),
      runs: [{ id: "mr1", taskId: "m1", model: "claude-sonnet-5-6", message: "", result: "Sample result. Seven of ten people allowed notifications before they saw what the app does.", startedAt: start - 3 * HOUR, completedAt: start - 2 * HOUR, reviewedAt: null, useful: false, memory: null, artifacts: [], suggestions: [] }],
      settings: { runLimit: 2, runExpiryMinutes: 240, agent: { pace: "once a day", connectedAt: start - DAY } },
    },
  },
};

export const listWorkspaces = (): Workspace[] =>
  names.map((w) => ({ ...w, toReview: closed[w.id]?.board.runs.filter((r) => runState(r, closed[w.id].board.settings.runExpiryMinutes) === "review").length ?? 0 }));

export function saveWorkspace(id: string | null, name: string): Workspace {
  if (id) names = names.map((w) => (w.id === id ? { id, name } : w));
  else names = [...names, { id: (id = String(++named)), name }];
  return { id, name, toReview: 0 };
}

export const closedBoard = (id: string): Board => (closed[id] ??= empty()).board;

export function importElsewhere(id: string) {
  const now = closedBoard(id);
  const board = replaced(picked!.board, now);
  const { name } = picked!;
  if (now.spaces.length) closed[id].saved = [{ id: `rev${++savedCount}`, name: `Before importing “${name}”`, savedAt: Date.now(), automatic: true, board: copy(now) }, ...closed[id].saved];
  closed[id].board = { ...board, items: items.filter((i) => board.areas.some((a) => a.id === i.areaId)) };
}

export function importWorkspace(name: string): Workspace {
  const made = saveWorkspace(null, name);
  importElsewhere(made.id);
  return listWorkspaces().find((w) => w.id === made.id)!;
}

export function deleteWorkspace(id: string) {
  names = names.filter((w) => w.id !== id);
  delete closed[id];
}

export function openWorkspace(from: string, to: string, { spaces, areas, tasks, runs, actionItems, notes, items, settings: s }: Sample): Sample {
  closed[from] = { board: { spaces, areas, tasks, runs, actionItems, notes, items, settings: { ...s } }, dueOrder, arranged, saved };
  const next = closed[to] ?? empty();
  delete closed[to];
  ({ dueOrder, arranged, saved } = next);
  Object.assign(settings, next.board.settings);
  return next.board;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `localStorage["mock-update"]` = "1" offers what CHANGELOG.md has as an update from 0.0.0. With "fail" its download fails halfway. */
export async function checkUpdate(): Promise<AvailableUpdate | null> {
  if (!localStorage.getItem("mock-update")) return null;
  const { default: changelog } = await import("../CHANGELOG.md?raw");
  const version = /^## (\d\S*)/m.exec(changelog)?.[1];
  return version ? { version, currentVersion: "0.0.0", changelog } : null;
}

export async function downloadUpdate(onProgress: (progress: DownloadProgress) => void) {
  const total = 14_000_000;
  for (let downloaded = 0; downloaded <= total; downloaded += 700_000) {
    onProgress({ downloaded, total });
    if (downloaded > total / 2 && localStorage.getItem("mock-update") === "fail") throw "GitHub stopped answering.";
    await sleep(100);
  }
}

/** The app would restart, so in the browser it stays at that. */
export const installUpdate = () => sleep(600).then(() => new Promise<void>(() => {}));
