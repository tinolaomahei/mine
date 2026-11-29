// The mine Discord server, as data. setup.mjs makes the server match this.

export const BRAND = {
  gum: 0xf7a6cb,       // bubblegum, the accent
  deep: 0xe8609e,      // deeper pink
  ring: 0xc495b5,      // the growth-ring lavender
  site: "https://mine.computer",
  repo: "https://github.com/tinolaomahei/mine",
};

const R = BRAND.repo;
export const LINKS = {
  download: BRAND.site,
  github: R,
  conduct: `${R}/blob/main/CODE_OF_CONDUCT.md`,
  contributing: `${R}/blob/main/CONTRIBUTING.md`,
  security: `${R}/security/advisories/new`,
  goodFirst: `${R}/issues?q=is%3Aopen+label%3A%22good+first+issue%22`,
  newIssue: `${R}/issues/new/choose`,
};

export const GUILD = {
  name: "mine",
  description: "The community for mine, a desktop AI harness that starts as one button and grows into yours.",
  icon: "assets/icon.png",
  splash: "assets/splash.png",   // invite background, needs boost level 1
  banner: "assets/banner.png",   // server banner, needs boost level 2
};

// Roles, highest first. perms are names from PERMS in setup.mjs.
export const ROLES = [
  { key: "maintainer", name: "maintainer", color: BRAND.gum, hoist: true, perms: ["ADMINISTRATOR"] },
  { key: "moderator", name: "moderator", color: BRAND.deep, hoist: true, mentionable: true,
    perms: ["KICK_MEMBERS", "BAN_MEMBERS", "MANAGE_MESSAGES", "MANAGE_THREADS", "MODERATE_MEMBERS",
            "MANAGE_NICKNAMES", "VIEW_AUDIT_LOG", "MANAGE_EVENTS", "MUTE_MEMBERS", "MOVE_MEMBERS"] },
  { key: "contributor", name: "contributor", color: BRAND.ring, hoist: true },
  { key: "releasePings", name: "release pings", color: 0 },
  { key: "eventPings", name: "event pings", color: 0 },
];

export const EMOJI = [
  { name: "mine", file: "assets/emoji-mark.png" },
  { name: "mine_m", file: "assets/emoji-m.png" },
];

// type: text | news | forum | voice | stage. access: readonly | private (mods only).
// Channels marked early exist before Community is switched on (Discord needs them for it).
export const CATEGORIES = [
  { key: "start", name: "start here", channels: [
    { key: "welcome", name: "welcome", type: "text", access: "readonly",
      topic: "What mine is and where everything lives." },
    { key: "rules", name: "rules", type: "text", access: "readonly", early: true,
      topic: "House rules. A short read." },
    { key: "announcements", name: "announcements", type: "news", access: "readonly",
      topic: "News about mine. Grab the release pings role in Channels & Roles if you want a nudge." },
    { key: "releases", name: "releases", type: "news", access: "readonly",
      topic: "Every new version of mine, straight from GitHub." },
  ]},
  { key: "community", name: "community", channels: [
    { key: "general", name: "general", type: "text",
      topic: "Anything mine. Say hi :)" },
    { key: "introductions", name: "introductions", type: "text",
      topic: "Who you are, what you do, and what you're using mine for." },
    { key: "showcase", name: "showcase", type: "forum", layout: "gallery", reaction: "🩷",
      topic: "Show what you've made with mine: widgets, commands, themes, connections, your whole setup. A screenshot or a short clip goes a long way. Check it for tokens and personal details before you post.",
      tags: [["Widget", "🧩"], ["Command", "⚡"], ["Theme", "🎨"], ["Connection", "🔌"], ["Setup", "🖥️"]] },
    { key: "offtopic", name: "off-topic", type: "text",
      topic: "Everything else. Keep it kind." },
  ]},
  { key: "helpideas", name: "help & ideas", channels: [
    { key: "help", name: "help", type: "forum", layout: "list", reaction: "✅",
      topic: "One post per question. Say what you tried, your OS, your version of mine and which agent you're running. Screenshots help, but check them for tokens first. Tag it Solved once you're sorted. Security problems go to GitHub privately, not here.",
      tags: [["Windows", "🪟"], ["macOS", "🍎"], ["Linux", "🐧"], ["Agents", "🤖"], ["Connections", "🔌"], ["Widgets & commands", "🧩"], ["Solved", "✅"]] },
    { key: "ideas", name: "ideas", type: "forum", layout: "list", reaction: "👍",
      topic: "What should mine do next? One idea per post, with the problem it solves for you. Upvote the ones you'd use with a 👍.",
      tags: [["Idea", "💡"], ["Under consideration", "👀", true], ["Planned", "🗓️", true], ["Shipped", "🚀", true], ["Not planned", "🙅", true]] },
  ]},
  { key: "building", name: "building mine", channels: [
    { key: "contributing", name: "contributing", type: "text",
      topic: "How to get started on the code, and where to ask before you start something big." },
    { key: "dev", name: "dev", type: "text",
      topic: "Working on mine itself: the desktop app, the landing page, the mine.json spec." },
    { key: "github", name: "github", type: "text", access: "readonly",
      topic: "Pull requests, issues and commits from the mine repo." },
  ]},
  { key: "voice", name: "voice", channels: [
    { key: "lounge", name: "lounge", type: "voice" },
    { key: "officehours", name: "office hours", type: "stage",
      topic: "Community calls and live building." },
  ]},
  { key: "mods", name: "mods", access: "private", channels: [
    { key: "modchat", name: "mod-chat", type: "text", access: "private" },
    { key: "modlog", name: "mod-log", type: "text", access: "private",
      topic: "AutoMod alerts land here." },
    { key: "discordupdates", name: "discord-updates", type: "text", access: "private", early: true,
      topic: "Notices from Discord about the server." },
  ]},
];

// Shown to people before they join the chat (Community welcome screen).
export const WELCOME_SCREEN = {
  description: "The mine community. Ask for help, show what you've built and help shape what's next.",
  channels: [
    ["rules", "Start with the house rules", "📜"],
    ["introductions", "Say hi and tell us what you're building", "👋"],
    ["help", "Stuck? Ask in here", "🛟"],
    ["showcase", "See what people have made", "🧩"],
    ["releases", "What's new in mine", "🚀"],
  ],
};

// Onboarding: channels everyone sees, then two optional questions.
export const ONBOARDING = {
  defaults: ["welcome", "rules", "announcements", "releases", "general", "introductions", "showcase", "help", "ideas", "offtopic"],
  prompts: [
    { title: "What brings you to mine?", single: false, options: [
      { title: "I'm trying it out", description: "Help when you need it, and ideas from other people", emoji: "🌱", channels: ["help", "showcase"] },
      { title: "I'm making widgets and commands", description: "Share them and see how others do it", emoji: "🧩", channels: ["showcase", "dev"] },
      { title: "I'd like to help build mine", description: "The code, the issues, and the people working on them", emoji: "🛠️", channels: ["contributing", "dev", "github"] },
    ]},
    { title: "Want a ping when…", single: false, options: [
      { title: "a new version ships", description: "A mention in releases for each new version", emoji: "🚀", roles: ["releasePings"], channels: ["releases"] },
      { title: "there's a community call", description: "Office hours and live building sessions", emoji: "🎙️", roles: ["eventPings"], channels: ["officehours"] },
    ]},
  ],
};

// GitHub repo events, sent to Discord's /github webhook endpoint.
export const GITHUB_FEEDS = [
  { channel: "releases", name: "mine releases", events: ["release"] },
  { channel: "github", name: "mine on GitHub", events: ["pull_request", "issues", "push", "watch"] },
];

// The messages the bot posts and keeps up to date.
export const MESSAGES = {
  welcome: {
    image: "assets/welcome.png",
    embed: (c) => ({
      title: "Welcome to mine",
      description: [
        "Hey, welcome in. mine is a desktop AI harness that starts as one button and grows into yours. You talk to it, it runs your agent, and over time it picks up commands, widgets and connections that are yours.",
        "",
        "I started mine for myself and I'm building it in the open, so this is where the people using it, building on it and helping make it hang out. It's early days, so say hi :)",
      ].join("\n"),
      fields: [{ name: "Where to go", value: [
        `${c.rules} house rules, a short read`,
        `${c.introductions} tell us who you are and what you're using mine for`,
        `${c.help} stuck? one post per question`,
        `${c.showcase} the widgets, commands and themes you've made`,
        `${c.ideas} what mine should do next`,
        `${c.contributing} if you'd like to help build it`,
      ].join("\n") }, { name: "Pings", value: "Pick up release pings or event pings any time from **Channels & Roles** at the top of the channel list." }],
    }),
    buttons: [["Download mine", LINKS.download], ["GitHub", LINKS.github], ["Code of conduct", LINKS.conduct]],
  },
  rules: {
    image: "assets/rules.png",
    embed: (c) => ({
      title: "House rules",
      description: [
        "mine follows the [Contributor Covenant 2.1](" + LINKS.conduct + "). Here's the short version for this server.",
        "",
        "**1. Be kind.** Be patient with people who are new, give feedback on the work and not the person, and own it when you get something wrong.",
        "",
        `**2. Keep it roughly on topic.** mine, agents, and the things you build with them. Everything else is welcome in ${c.offtopic}.`,
        "",
        `**3. Ask in ${c.help}, not DMs.** Answers in the open help the next person with the same problem.`,
        "",
        "**4. Keep secrets secret.** Don't post tokens, API keys or anyone's personal details. Screenshots of mine can show connections and file paths, so check them before you post.",
        "",
        "**5. Security problems go private.** If you've found one, report it through [GitHub's private reporting](" + LINKS.security + ") rather than posting it here.",
        "",
        `**6. No spam or ads.** Showing what you've made with mine in ${c.showcase} is very welcome. Unrelated promotion, invite links and unsolicited DMs aren't.`,
        "",
        "**7. Nothing NSFW, hateful or harassing.** No exceptions.",
        "",
        "**8. Mods have the final say.** If something's off, ping @moderator or right-click the message and report it. Breaking the rules usually means a warning, then a timeout, then a ban.",
      ].join("\n"),
    }),
    buttons: [["Code of conduct", LINKS.conduct], ["Report a security problem", LINKS.security]],
  },
  contributing: {
    embed: (c) => ({
      title: "Helping build mine",
      description: [
        "Thanks for taking a look. I'd love help with mine, whether that's a bug report, an idea, a fix or a whole new feature.",
        "",
        "**Small fixes** (typos, an obvious bug, a broken link) can go straight to a pull request.",
        `**Anything bigger** (a new feature, a change in behaviour, a new dependency) is worth an issue or a chat in ${c.dev} first, so nobody spends a weekend on something that won't land.`,
        "",
        "You'll need a recent Node (I'm on 24), and Claude Code or Pi signed in if you want the agent side working. The contributing guide has the rest, and issues labelled `good first issue` are a decent place to start.",
        "",
        "Once your first pull request is merged, you'll get the contributor role here.",
      ].join("\n"),
    }),
    buttons: [["Contributing guide", LINKS.contributing], ["Good first issues", LINKS.goodFirst], ["Open an issue", LINKS.newIssue]],
  },
};
