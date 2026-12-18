/* ==========================================
   PEX.ai â€” front-end (built-in AI)
   - No API, no keys, no backend.
   - Chatty built-in responder + code help + built-in image generator.
   ========================================== */
(() => {
  'use strict';

  // ---------- DOM ----------
  const sidebar = document.getElementById('sidebar');
  const sidebarOverlay = document.getElementById('sidebarOverlay');
  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  const chatListEl = document.getElementById('chatList');
  const messagesEl = document.getElementById('messages');
  const emptyState = document.getElementById('emptyState');
  const chatArea = document.getElementById('chatArea');
  const topbarTitle = document.getElementById('topbarTitle');
  const userInput = document.getElementById('userInput');
  const sendBtn = document.getElementById('sendBtn');
  const attachBtn = document.getElementById('attachBtn');
  const fileInput = document.getElementById('fileInput');
  const attachmentsEl = document.getElementById('attachments');
  const composer = document.getElementById('composer');
  const heroLogo = document.getElementById('heroLogo');
  const brandLogoWrap = document.getElementById('brandLogoWrap');
  const settingsModal = document.getElementById('settingsModal');
  const modelSelect = document.getElementById('modelSelect');

  // ---------- State ----------
  const STORAGE_KEY = 'pex_ai_v3';
  let state = loadState();
  let pendingAttachments = [];
  let isGenerating = false;
  let abortTyping = null;

  function uid() { return 'm_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  function nowISO() { return new Date().toISOString(); }

  function defaultState() {
    const chat = { id: uid(), title: 'New chat', createdAt: nowISO(), updatedAt: nowISO(), messages: [] };
    return {
      activeChatId: chat.id,
      chats: [chat],
      settings: {
        userName: 'You',
        enterToSend: true,
        showTimestamps: false,
        model: 'pex-1'
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.chats) && parsed.chats.length) return parsed;
      }
      for (const k of ['pex_ai_v2', 'pex_ai_v1']) {
        const old = localStorage.getItem(k);
        if (old) {
          try {
            const p = JSON.parse(old);
            if (p && Array.isArray(p.chats) && p.chats.length) {
              localStorage.removeItem(k);
              if (p.settings) { delete p.settings.connections; }
              return p;
            }
          } catch {}
        }
      }
    } catch {}
    return defaultState();
  }

  function saveState() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {} }

  function activeChat() {
    let chat = state.chats.find(c => c.id === state.activeChatId);
    if (!chat) { chat = state.chats[0]; state.activeChatId = chat.id; }
    return chat;
  }

  function setActiveChat(id) { state.activeChatId = id; saveState(); renderAll(); closeSidebarMobile(); }
  function createNewChat() { const chat = { id: uid(), title: 'New chat', createdAt: nowISO(), updatedAt: nowISO(), messages: [] }; state.chats.unshift(chat); state.activeChatId = chat.id; saveState(); renderAll(); closeSidebarMobile(); return chat; }
  function deleteChat(id) {
    const idx = state.chats.findIndex(c => c.id === id);
    if (idx === -1) return;
    state.chats.splice(idx, 1);
    if (!state.chats.length) { const c = { id: uid(), title: 'New chat', createdAt: nowISO(), updatedAt: nowISO(), messages: [] }; state.chats.push(c); state.activeChatId = c.id; }
    else if (state.activeChatId === id) { state.activeChatId = state.chats[Math.max(0, idx - 1)].id; }
    saveState(); renderAll();
  }

  function touchChat(chat, maybeTitleFrom) {
    chat.updatedAt = nowISO();
    if (chat.title === 'New chat' && maybeTitleFrom) {
      const t = maybeTitleFrom.replace(/\s+/g, ' ').trim().slice(0, 42);
      if (t) chat.title = t + (maybeTitleFrom.trim().length > 42 ? 'â€¦' : '');
    }
  }

  function addMessageToState(role, content, attachments, extra) {
    const chat = activeChat();
    const msg = { id: uid(), role, content, createdAt: nowISO(), attachments: attachments || [], ...(extra || {}) };
    chat.messages.push(msg);
    touchChat(chat, role === 'user' ? content : null);
    saveState();
    return msg;
  }

  // ---------- Utilities ----------
  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtTime(iso) { try { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { return ''; } }
  function autoResize() { userInput.style.height = 'auto'; userInput.style.height = Math.min(userInput.scrollHeight, 220) + 'px'; }
  function scrollToBottom(smooth = true) { requestAnimationFrame(() => { chatArea.scrollTo({ top: chatArea.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); }); }

  function setGenerating(on) {
    isGenerating = on;
    if (heroLogo) heroLogo.classList.toggle('generating', on);
    if (brandLogoWrap) brandLogoWrap.classList.toggle('generating', on);
    document.querySelectorAll('.pex-avatar-wrap').forEach(el => el.classList.toggle('generating', on));
    if (on) { sendBtn.classList.add('stop'); sendBtn.title = 'Stop'; }
    else { sendBtn.classList.remove('stop'); sendBtn.title = 'Send'; }
  }

  // ---------- Built-in image generator ----------
  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function() { let t = a += 0x6D2B79F5; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function pick(rand, arr) { return arr[Math.floor(rand() * arr.length)]; }

  function generateImage(prompt) {
    const w = 1024, h = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    const seed = hashString(prompt || 'pex');
    const rand = mulberry32(seed);

    const palettes = [
      ['#0b1020', '#2a3a6a', '#8fb3ff', '#ffd6a8'],
      ['#0a0f14', '#1f4d4d', '#7ee0c8', '#e8fff7'],
      ['#140b1f', '#5a2d82', '#ff8bd1', '#ffd7f0'],
      ['#101010', '#3a2f1f', '#f2c57c', '#fff2d9'],
      ['#07131a', '#114b6a', '#67d2ff', '#dff7ff'],
      ['#120f0f', '#6b2f2f', '#ff9b7a', '#ffe3d8']
    ];
    const pal = pick(rand, palettes);
    const bg = ctx.createLinearGradient(0, 0, w * (0.3 + rand()*0.7), h);
    bg.addColorStop(0, pal[0]);
    bg.addColorStop(0.55, pal[1]);
    bg.addColorStop(1, '#050608');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // glow blobs
    for (let i = 0; i < 5; i++) {
      const x = rand() * w, y = rand() * h, r = 180 + rand() * 320;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const c = pal[2 + (i % 2)];
      g.addColorStop(0, c + 'cc');
      g.addColorStop(1, c + '00');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    // shapes
    ctx.globalAlpha = 0.55;
    for (let i = 0; i < 18; i++) {
      ctx.beginPath();
      const x = rand() * w, y = rand() * h;
      const r = 30 + rand() * 220;
      ctx.strokeStyle = pick(rand, [pal[2], pal[3], '#ffffff']);
      ctx.lineWidth = 1 + rand() * 3;
      if (rand() > 0.5) { ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke(); }
      else { ctx.save(); ctx.translate(x, y); ctx.rotate(rand() * Math.PI); ctx.strokeRect(-r/2, -r/2, r, r * (0.4 + rand())); ctx.restore(); }
    }
    ctx.globalAlpha = 1;

    // stars / particles
    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.1 + rand() * 0.7})`;
      ctx.beginPath();
      ctx.arc(rand() * w, rand() * h, rand() * 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // center frame
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    roundRect(ctx, 70, 70, w - 140, h - 140, 28);
    ctx.stroke();

    // prompt text
    const label = 'PEX GENERATED IMAGE';
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = '700 26px Inter, Arial, sans-serif';
    ctx.fillText(label, 100, 130);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 54px Inter, Arial, sans-serif';
    const lines = wrapText(ctx, (prompt || 'Your image').trim(), w - 200, 2);
    lines.forEach((line, i) => ctx.fillText(line, 100, 210 + i * 66));

    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.font = '500 24px Inter, Arial, sans-serif';
    ctx.fillText('Built-in PEX image generator', 100, h - 110);

    return canvas.toDataURL('image/png');
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function wrapText(ctx, text, maxWidth, maxLines) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (let i = 0; i < words.length; i++) {
      const test = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = words[i];
        if (lines.length === maxLines - 1) break;
      } else {
        line = test;
      }
    }
    const used = lines.join(' ').split(/\s+/).filter(Boolean).length;
    const rest = words.slice(used).join(' ');
    if (rest) {
      let last = rest;
      while (ctx.measureText(last).width > maxWidth && last.length > 4) last = last.slice(0, -4);
      if (ctx.measureText(last).width > maxWidth) last = last.slice(0, 18);
      if (rest !== last) last = last.trim() + 'â€¦';
      lines.push(last);
    } else if (line) {
      lines.push(line);
    }
    return lines.slice(0, maxLines);
  }
  // ---------- Built-in PEX brain ----------
  function detectIntent(text) {
    const raw = String(text || '').trim();
    const t = raw.toLowerCase();
    return {
      raw, t,
      isGreeting: /^(hi|hello|hey|yo|sup|wsp|wsg|what'?s up|hola|yo+|heyy+|hii+)\b/.test(t),
      isWsg: /^(wsg|what'?s good|whats good)\b/.test(t),
      isWyd: /^(wyd|what you doing|what u doing|whatcha doing)\b/.test(t),
      isHru: /\b(how are you|how r u|how you doing|you good|hru|how u doing)\b/.test(t),
      isWho: /\b(who are you|what are you|your name|are you (chatgpt|claude|gpt|gemini|ai|real|human|a bot|robot))\b/.test(t),
      asksCapabilities: /\b(what can you do|what do you do|what can u do|how can you help|capabilities|help me)\b/.test(t),
      asksImage: /\b(generate|make|create|draw|design|render|imagine)\b.*\b(image|picture|photo|pic|logo|wallpaper|poster|banner|art|pfp|avatar|icon|background)\b|\b(image|picture|photo|pic|logo|wallpaper|poster|banner|art|pfp|avatar|icon|background)\b.*\b(generate|make|create|draw|design|render|of)\b/.test(t),
      asksCode: /\b(code|script|function|program|build|make|create|write|fix|debug|error|bug|html|css|javascript|js|python|lua|luau|roblox|c\+\+|c#|java|sql|php|api|json|website|site|page|app|bot)\b/.test(t),
      asksRoblox: /\b(roblox|roblox studio|luau|lua|leaderstats|datastore|obby|tycoon|simulator|remoteevent|remote function|kill brick|spawn)\b/.test(t),
      asksWebsite: /\b(website|web ?site|landing page|web page|html|css|portfolio|homepage)\b/.test(t),
      asksExplain: /^(what|why|how|when|where|who|can you explain|explain|tell me about|define)\b/.test(t) || /\?$/.test(t),
      isThanks: /\b(thanks|thank you|thx|ty|appreciate it|good job|nice|cool|awesome|perfect|bet|preesh|preciate)\b/.test(t),
      isBye: /^(bye|goodbye|cya|see ya|later|gn|good night|night)\b/.test(t),
      isSad: /\b(sad|depressed|mad|angry|upset|tired|stressed|anxious|lonely|bad day|not good|feeling down)\b/.test(t),
      isJoke: /\b(joke|funny|make me laugh|roast me|tell me something funny)\b/.test(t),
      wantsIdea: /\b(idea|ideas|suggest|suggestion|inspire|inspiration|what should i)\b/.test(t),
      saysYes: /^(yes|yep|yeah|yea|sure|ok|okay|bet|do it|go ahead|please|pls|yuh|ye)\b/.test(t),
      saysNo: /^(no|nah|nope|not really|nvm|never ?mind)\b/.test(t),
      isLaugh: /^(lol|lmao|lmfao|haha|hahaha|😂|💀|bruh)\b/.test(t),
      isShort: raw.length <= 20
    };
  }

  function detectStyle(text) {
    const raw = String(text || '');
    const t = raw.toLowerCase().trim();
    const slangWords = (t.match(/\b(wsg|wyd|wsp|bro|bruh|fr|frfr|ong|ngl|lowkey|highkey|bet|nah|yea|yuh|aight|ight|rn|idk|tbh|lmfao|lmao|lol|deadass|finna|gonna|tryna|cuz|tho|ur|u|r|smh|gg|goated|mid|bussin)\b/g) || []).length;
    const hasSlang = slangWords > 0 || /^(wsg|wyd|wsp|yo|sup)\b/.test(t);
    const robotic = /\b(status|request|query|response|affirmative|negative|acknowledged|processing|user|input|output|system|function|protocol)\b/.test(t)
      || /^(hello\.|greetings\.|i am |please provide|state your|initiate|execute)\b/i.test(raw.trim())
      || (/[.!]$/.test(raw.trim()) && raw.trim().split(/\s+/).length > 6 && slangWords === 0 && !/[!?]{2,}/.test(raw) && !/[😀-🙏]/u.test(raw));
    const excited = /!{2,}|\b(omg|lets go|let's go|fire|w|goat|crazy)\b/i.test(raw);
    const allLower = raw.length > 2 && raw === raw.toLowerCase() && /[a-z]/.test(raw);
    const capsHeavy = raw.length > 6 && raw === raw.toUpperCase() && /[A-Z]/.test(raw);
    return { hasSlang, robotic: robotic && !hasSlang, excited, allLower, capsHeavy, short: raw.trim().length <= 18 };
  }

  function styleWrap(style, casual, neutral, robotic) {
    if (style.robotic) return robotic;
    if (style.hasSlang) return casual;
    return neutral;
  }

  function matchPunctuation(style, text) {
    if (style.robotic) return text.replace(/[!]+/g, '.').replace(/😄|👋|😭|💀/g, '').replace(/\s{2,}/g, ' ').trim();
    return text;
  }

  function getLastUserMessage(chat) {
    for (let i = chat.messages.length - 2; i >= 0; i--) {
      if (chat.messages[i].role === 'user' && chat.messages[i].content) return chat.messages[i].content;
    }
    return '';
  }

  function pickOne(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function makeWebsiteCode(prompt) {
    const t = (prompt || '').toLowerCase();
    const name = /\b(portfolio|personal)\b/.test(t) ? 'My Portfolio' : /\b(shop|store)\b/.test(t) ? 'My Shop' : 'My Website';
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${name}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; background: #0f1115; color: #f5f7fb; }
    header { padding: 20px 32px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #2a2f3a; position: sticky; top: 0; background: #0f1115; }
    .logo { font-weight: 800; font-size: 1.2rem; }
    nav a { color: #cfd6e3; text-decoration: none; margin-left: 18px; }
    .hero { padding: 90px 32px; max-width: 1000px; margin: 0 auto; }
    .hero h1 { font-size: 3rem; margin: 0 0 16px; line-height: 1.1; }
    .hero p { color: #b8c0cf; font-size: 1.1rem; max-width: 600px; line-height: 1.7; }
    .btn { display: inline-block; margin-top: 24px; padding: 14px 22px; background: #ffffff; color: #111; border-radius: 10px; text-decoration: none; font-weight: 700; border: none; cursor: pointer; }
    .grid { max-width: 1000px; margin: 0 auto; padding: 20px 32px 80px; display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 18px; }
    .card { background: #181c25; border: 1px solid #2a2f3a; border-radius: 14px; padding: 22px; }
    .card h3 { margin: 0 0 8px; }
    .card p { margin: 0; color: #b8c0cf; line-height: 1.6; }
  </style>
</head>
<body>
  <header>
    <div class="logo">${name}</div>
    <nav>
      <a href="#features">Features</a>
      <a href="#contact">Contact</a>
    </nav>
  </header>

  <section class="hero">
    <h1>Build something people actually want.</h1>
    <p>This is a clean starter website. Change the text, colors, and sections to make it yours.</p>
    <button class="btn" id="actionBtn">Get Started</button>
  </section>

  <section class="grid" id="features">
    <div class="card"><h3>Fast</h3><p>Simple layout that loads quick.</p></div>
    <div class="card"><h3>Clean</h3><p>Easy to read and easy to edit.</p></div>
    <div class="card"><h3>Yours</h3><p>Swap the content and make it your own.</p></div>
  </section>

  <script>
    document.getElementById('actionBtn').addEventListener('click', () => {
      alert('Button works! Now customize this site.');
    });
  <\/script>
</body>
</html>`;
  }

  function makeRobloxCode(prompt) {
    const t = (prompt || '').toLowerCase();
    if (/\b(obby|checkpoint)\b/.test(t)) {
      return `-- Roblox Studio (Luau) Obby checkpoint + kill brick script
-- Put this Script in ServerScriptService

local Players = game:GetService("Players")

local checkpoints = workspace:WaitForChild("Checkpoints") -- Folder with parts named 1,2,3...
local killBricks = workspace:WaitForChild("KillBricks")   -- Folder with kill parts

Players.PlayerAdded:Connect(function(player)
\tlocal leaderstats = Instance.new("Folder")
\tleaderstats.Name = "leaderstats"
\tleaderstats.Parent = player

\tlocal stage = Instance.new("IntValue")
\tstage.Name = "Stage"
\tstage.Value = 1
\tstage.Parent = leaderstats

\tplayer.CharacterAdded:Connect(function(char)
\t\tlocal hrp = char:WaitForChild("HumanoidRootPart")
\t\tlocal cp = checkpoints:FindFirstChild(tostring(stage.Value))
\t\tif cp then
\t\t\thrp.CFrame = cp.CFrame + Vector3.new(0, 3, 0)
\t\tend
\tend)
end)

for _, cp in ipairs(checkpoints:GetChildren()) do
\tif cp:IsA("BasePart") then
\t\tcp.Touched:Connect(function(hit)
\t\t\tlocal player = Players:GetPlayerFromCharacter(hit.Parent)
\t\t\tif not player then return end
\t\t\tlocal stage = player:FindFirstChild("leaderstats") and player.leaderstats:FindFirstChild("Stage")
\t\t\tlocal num = tonumber(cp.Name)
\t\t\tif stage and num and num == stage.Value + 1 then
\t\t\t\tstage.Value = num
\t\t\tend
\t\tend)
\tend
end

for _, brick in ipairs(killBricks:GetChildren()) do
\tif brick:IsA("BasePart") then
\t\tbrick.Touched:Connect(function(hit)
\t\t\tlocal hum = hit.Parent:FindFirstChildOfClass("Humanoid")
\t\t\tif hum then hum.Health = 0 end
\t\tend)
\tend
end`;
    }

    return `-- Roblox Studio (Luau) Coin + leaderstats script
-- 1) Put this Script in ServerScriptService
-- 2) Make a Part in Workspace named "Coin" (or duplicate it)

local Players = game:GetService("Players")
local Workspace = game:GetService("Workspace")

Players.PlayerAdded:Connect(function(player)
\tlocal leaderstats = Instance.new("Folder")
\tleaderstats.Name = "leaderstats"
\tleaderstats.Parent = player

\tlocal coins = Instance.new("IntValue")
\tcoins.Name = "Coins"
\tcoins.Value = 0
\tcoins.Parent = leaderstats
end)

local function setupCoin(coin)
\tif not coin:IsA("BasePart") then return end
\tlocal debounce = false

\tcoin.Touched:Connect(function(hit)
\t\tif debounce then return end
\t\tlocal character = hit.Parent
\t\tlocal player = Players:GetPlayerFromCharacter(character)
\t\tif not player then return end

\t\tlocal stats = player:FindFirstChild("leaderstats")
\t\tlocal coins = stats and stats:FindFirstChild("Coins")
\t\tif not coins then return end

\t\tdebounce = true
\t\tcoins.Value += 1
\t\tcoin.Transparency = 1
\t\tcoin.CanCollide = false

\t\ttask.delay(2, function()
\t\t\tcoin.Transparency = 0
\t\t\tcoin.CanCollide = true
\t\t\tdebounce = false
\t\tend)
\tend)
end

for _, obj in ipairs(Workspace:GetDescendants()) do
\tif obj.Name == "Coin" then setupCoin(obj) end
end

Workspace.DescendantAdded:Connect(function(obj)
\tif obj.Name == "Coin" then setupCoin(obj) end
end)`;
  }

  function makeJsCode(prompt) {
    const t = (prompt || '').toLowerCase();
    if (/\b(todo|to-do|list)\b/.test(t)) {
      return `// Simple to-do list (JavaScript)
const todos = [];

function addTodo(text) {
  const item = { id: Date.now(), text: String(text).trim(), done: false };
  if (!item.text) return null;
  todos.push(item);
  return item;
}

function toggleTodo(id) {
  const todo = todos.find(t => t.id === id);
  if (todo) todo.done = !todo.done;
  return todo;
}

function removeTodo(id) {
  const i = todos.findIndex(t => t.id === id);
  if (i !== -1) todos.splice(i, 1);
}

addTodo("Learn JavaScript");
addTodo("Build something cool");
toggleTodo(todos[0].id);
console.log(todos);`;
    }
    return `// JavaScript example
function greet(name) {
  const clean = String(name || "friend").trim();
  return \`Hey, \${clean}! Welcome.\`;
}

function sum(numbers) {
  return numbers.reduce((total, n) => total + n, 0);
}

console.log(greet("PEX user"));
console.log("Sum:", sum([5, 10, 15]));`;
  }

  function makePythonCode(prompt) {
    const t = (prompt || '').toLowerCase();
    if (/\b(calculator)\b/.test(t)) {
      return `# Simple calculator (Python)

def calculate(a, op, b):
    if op == "+":
        return a + b
    if op == "-":
        return a - b
    if op == "*":
        return a * b
    if op == "/":
        if b == 0:
            return "Error: can't divide by zero"
        return a / b
    return "Unknown operator"

print(calculate(10, "+", 5))
print(calculate(10, "*", 3))`;
    }
    return `# Python example

def greet(name="friend"):
    return f"Hey, {name}! Welcome."


def count_words(text):
    words = [w for w in text.split() if w.strip()]
    return len(words)


message = "PEX makes coding easier"
print(greet("PEX user"))
print("Words:", count_words(message))`;
  }

  function buildCodeReply(prompt, style) {
    const t = (prompt || '').toLowerCase();
    const intro = (casual, neutral, robotic) => matchPunctuation(style, styleWrap(style, casual, neutral, robotic));

    if (/\b(roblox|luau|leaderstats|obby|coin|datastore)\b/.test(t)) {
      const head = intro(
        "bet, say less — here's a roblox script for that:",
        "Got you — here's a Roblox Studio script you can use:",
        "Request received. Roblox Studio LuaU script generated:"
      );
      return head + "\n\n```lua\n" + makeRobloxCode(prompt) + "\n```\n\n" + intro(
        "drop it in ServerScriptService (Script). tell me what u wanna add and i'll tweak it.",
        "**Where to put it:** ServerScriptService (as a Script). Tell me what you want to add and I’ll tweak it.",
        "Deployment location: ServerScriptService (Script). Provide additional requirements for modification."
      );
    }
    if (/\b(html|css|website|web ?site|landing page|homepage|portfolio)\b/.test(t)) {
      const head = intro(
        "say less — here's a clean website starter:",
        "Got you — here's a clean website starter:",
        "Request received. Website template generated:"
      );
      return head + "\n\n```html\n" + makeWebsiteCode(prompt) + "\n```\n\n" + intro(
        "if u want different colors/name/sections just tell me the vibe.",
        "Want me to change the colors, name, or sections? Just tell me the vibe.",
        "Specify desired colors, name, or sections for further modification."
      );
    }
    if (/\b(python|py)\b/.test(t)) {
      return intro("bet — python coming right up:", "Here’s a Python example you can run:", "Request received. Python code sample generated:") +
        "\n\n```python\n" + makePythonCode(prompt) + "\n```\n\n" +
        intro("tell me what u want it to do and i'll shape it around that.", "Tell me what you want the script to do and I’ll shape it around that.", "Specify desired functionality for code adaptation.");
    }
    if (/\b(javascript|js|node|react)\b/.test(t)) {
      return intro("bet — js version:", "Here’s a JavaScript version:", "Request received. JavaScript code sample generated:") +
        "\n\n```javascript\n" + makeJsCode(prompt) + "\n```\n\n" +
        intro("paste ur code or tell me the exact feature and i'll make it fit.", "If you paste your code or tell me the exact feature, I’ll make it fit your project.", "Provide existing code or feature requirements for integration.");
    }
    if (/\b(c#|csharp|unity)\b/.test(t)) {
      return intro("here's some c#:", "Here’s a simple C# example:", "Request received. C# code sample generated:") +
        "\n\n```csharp\nusing System;\n\nclass Program {\n    static void Main() {\n        Console.WriteLine(\"Hey from PEX!\");\n        int coins = 10;\n        coins += 5;\n        Console.WriteLine(\"Coins: \" + coins);\n    }\n}\n```\n\n" +
        intro("tell me what ur building and i'll write the exact thing.", "Tell me what you're building in C# and I’ll write the exact code for it.", "Specify target use case for exact implementation.");
    }

    return intro(
      "i got u. quick starter code:",
      "I got you. I can help with code. Here’s a quick starter example:",
      "Request acknowledged. Generic code template provided:"
    ) + "\n\n```javascript\n// Tell PEX what you want to build and it can adapt this\nfunction main() {\n  const goal = \"build something cool\";\n  console.log(\"Goal:\", goal);\n}\n\nmain();\n```\n\n" +
    intro(
      "tell me 3 things and i'll lock it in:\n1. language (js, python, lua, html, etc.)\n2. what it should do\n3. any code/error u got",
      "Tell me 3 things and I’ll give you better code:\n1. language (JS, Python, Lua, HTML, etc.)\n2. what it should do\n3. any code/error you already have",
      "Provide the following parameters for precise output:\n1. Programming language.\n2. Desired behavior.\n3. Existing code or error message (if any)."
    );
  }

  function answerQuestion(text, style) {
    const t = text.toLowerCase();
    const wrap = (casual, neutral, robotic) => matchPunctuation(style, styleWrap(style, casual, neutral, robotic));
    if (/\b(what is javascript|what'?s javascript)\b/.test(t)) return wrap("js is what makes websites actually do stuff — buttons, chats, animations, all that.", "JavaScript is the language that makes websites interactive — buttons, menus, chats, animations, all that.", "JavaScript is a programming language used to implement interactive behavior in web applications.");
    if (/\b(what is python)\b/.test(t)) return wrap("python is a clean easy coding language. ppl use it for scripts, bots, apps, all kinds of stuff.", "Python is a popular coding language that’s easy to read. People use it for scripts, bots, apps, and lots more.", "Python is a high-level programming language used for scripting, automation, applications, and data processing.");
    if (/\b(what is html)\b/.test(t)) return wrap("html is the skeleton of a website. css makes it look good, js makes it move.", "HTML is the structure of a web page. It’s the text, images, buttons, and sections. CSS makes it look good, and JavaScript makes it do things.", "HTML defines the structural content of a web page. CSS controls presentation. JavaScript controls behavior.");
    if (/\b(what is css)\b/.test(t)) return wrap("css is the drip for a website — colors, layout, fonts, all the visuals.", "CSS is what styles a website — colors, spacing, fonts, layout, animations.", "CSS is a stylesheet language used to control visual presentation and layout of web content.");
    if (/\b(what is roblox studio)\b/.test(t)) return wrap("roblox studio is where u build roblox games. u make the map and use lua scripts to make stuff actually work.", "Roblox Studio is the app people use to build Roblox games. You build the world, then use Luau scripts to make stuff work (coins, GUIs, shops, obbies, etc.).", "Roblox Studio is a development environment for creating Roblox experiences. Luau scripts define game logic and systems.");
    if (/\b(what is lua|what is luau)\b/.test(t)) return wrap("lua is a small scripting language. roblox uses luau, which is basically lua but tuned for roblox.", "Lua is a lightweight scripting language. Roblox uses Luau (a Lua version) for game scripts.", "Lua is a lightweight scripting language. Luau is Roblox's adapted variant used for game scripting.");
    if (/\b(what is an api)\b/.test(t)) return wrap("api is just how two apps talk to each other. one asks, other answers.", "An API is a way for two apps to talk to each other. Like: your website sends a message, the API sends back an answer.", "An API (Application Programming Interface) is an interface that allows software systems to exchange requests and responses.");
    if (/\b(what time)\b/.test(t)) return wrap(`it's ${new Date().toLocaleTimeString([], {hour:'numeric', minute:'2-digit'})} for u rn.`, `It’s ${new Date().toLocaleTimeString([], {hour:'numeric', minute:'2-digit'})} on your device right now.`, `Current local device time: ${new Date().toLocaleTimeString([], {hour:'numeric', minute:'2-digit'})}.`);
    return null;
  }

  async function getPexReply(userText, opts = {}) {
    const text = String(userText || '').trim();
    const attachments = (opts && opts.attachments) || [];
    const chat = activeChat();
    const lastUser = getLastUserMessage(chat);
    const intent = detectIntent(text);
    const style = detectStyle(text);
    const name = (state.settings.userName && state.settings.userName !== 'You') ? state.settings.userName : '';
    const n = name ? ` ${name}` : '';
    const wrap = (casual, neutral, robotic) => matchPunctuation(style, styleWrap(style, casual, neutral, robotic));

    // Image generation
    if (intent.asksImage) {
      const prompt = text
        .replace(/^(can you |please |pls |hey pex )/i, '')
        .replace(/\b(generate|make|create|draw|design|render|imagine|an?|me|a|image|picture|photo|pic|logo|wallpaper|poster|banner|art|pfp|avatar|icon|background|of|for)\b/gi, ' ')
        .replace(/\s+/g, ' ').trim() || text;
      const dataUrl = generateImage(prompt);
      return {
        text: wrap(
          `done${n} — made that image for **${prompt}**. want a diff vibe? tell me the colors/style.`,
          `Done${n} — I made an image for **${prompt}**.\n\nWant a different vibe? Tell me the style/colors (like “dark blue neon”, “cute pink”, “gaming logo”).`,
          `Image generation complete. Subject: **${prompt}**.\n\nProvide alternate style parameters if revision is required.`
        ),
        imageDataUrl: dataUrl,
        imageName: 'pex-image.png'
      };
    }

    // Small talk / vibe
    if (intent.isWsg) {
      return { text: wrap(
        pickOne([`wsg${n} bro`, `wsg${n}`, `chillin, wsg${n}`, `not much, wsg wit u${n}`]),
        pickOne([`What’s good${n}! What are we working on?`, `Not much${n}, what’s good with you?`]),
        pickOne([`Status: operational.${n ? ' User:' + n + '.' : ''} State your request.`, `Greetings. I am ready for your request.`])
      )};
    }
    if (intent.isWyd) {
      return { text: wrap(
        pickOne([`just chillin rn, u?`, `talkin to u lol. wyd${n}`, `helping ppl build stuff, wyd`]),
        pickOne([`Just hanging out here ready to help. What are you up to?`, `Chatting with you and ready to build something. Wyd?`]),
        pickOne([`Current activity: awaiting user input. What is your current objective?`, `Idle. Ready to process your next request.`])
      )};
    }
    if (intent.isHru) {
      return { text: wrap(
        pickOne([`i'm good bro, wbu`, `chillin fr. you good?`, `i'm straight, what about u`]),
        pickOne([`I’m good! What about you${n}?`, `Doing good. How are you doing?`]),
        pickOne([`System status: normal. How are you?`, `Operational. How may I assist you?`])
      )};
    }
    if (intent.isGreeting) {
      return { text: wrap(
        pickOne([`yo${n}`, `hey${n} what's up`, `yo${n} wsg`, `hey${n}, what we on?`]),
        pickOne([`Hey${n}! What’s up? What are we building today?`, `Hey${n}! I’m here. Throw me an idea, a question, or some code.`]),
        pickOne([`Hello${n}. Ready for input.`, `Greetings${n}. How can I assist you?`])
      )};
    }
    if (intent.isWho) {
      return { text: wrap(
        "i'm pex. i can chat, help with code, and make images. what's the move?",
        "I’m **PEX** — I can chat, help with code, and generate images. I’m not a full game maker app, but I can definitely help you build stuff.",
        "I am PEX. Function: conversational assistant with code generation and basic image generation capabilities."
      )};
    }
    if (intent.asksCapabilities) {
      return { text: wrap(
        "i can chat, write/fix code, and make images. just tell me what u need.",
        "I can do a bunch of stuff:\n\n- **Chat** like a normal person (ask me anything)\n- **Write code** (HTML/CSS/JS, Python, Lua/Roblox, etc.)\n- **Fix/debug code** if you paste it\n- **Generate images** (just say “make an image of …”)\n- **Explain things** in simple words\n\nWhat do you want to do?",
        "Capabilities:\n\n- Conversational responses\n- Code generation (HTML/CSS/JS, Python, Lua/Roblox, C#, etc.)\n- Code debugging when source is provided\n- Basic image generation\n- Explanations and general Q&A"
      )};
    }
    if (intent.isThanks) {
      return { text: wrap(
        pickOne([`np${n}`, `all good${n}`, `say less`, `got u`]),
        pickOne([`Anytime${n}! What else you wanna make?`, `No problem 😄 What’s next?`]),
        pickOne([`Acknowledged.`, `You are welcome. Do you have another request?`])
      )};
    }
    if (intent.isBye) {
      return { text: wrap(
        pickOne([`aight later${n}`, `cya${n}`, `bet, later`]),
        pickOne([`See ya${n}! Come back whenever you wanna build something.`, `Later${n} 👋`]),
        pickOne([`Session ended. Goodbye.`, `Goodbye.`])
      )};
    }
    if (intent.isLaugh) {
      return { text: wrap(
        pickOne([`lmao 💀`, `nah that's funny fr`, `lol`]),
        pickOne([`Lmao 😄`, `Haha, that got me.`]),
        pickOne([`Acknowledged. Humor detected.`, `Noted.`])
      )};
    }
    if (intent.isSad) {
      return { text: wrap(
        "damn that sucks. i'm here tho. wanna talk about it or just distract yourself and build something?",
        "Dang, that sounds rough. I’m here though. If you wanna talk about it, I’ll listen. If you want a distraction, we can build something cool together too.",
        "I understand. That is a difficult situation. If you want, describe the issue and I can assist or provide a distraction task."
      )};
    }
    if (intent.isJoke) {
      return { text: wrap(
        pickOne([
          "why did the programmer quit? cuz he didn't get arrays 💀",
          "i told my code a joke... it didn't get the reference.",
          "roblox devs don't need therapy, they just need their script to stop erroring on line 1."
        ]),
        pickOne([
          "Why did the programmer quit? Because they didn’t get arrays. 😭",
          "I told my code a joke… but it didn’t get the reference.",
          "Why do Roblox devs love Lua? Because it’s light and doesn’t argue back (most of the time)."
        ]),
        pickOne([
          "Joke output: Why did the programmer quit? Because they did not receive arrays.",
          "Joke output: The code failed to execute the joke because it lacked a reference."
        ])
      )};
    }

    // Code / scripts
    if (intent.asksCode || intent.asksRoblox || intent.asksWebsite) {
      if (text.length < 25 && !/\b(coin|obby|shop|gui|leaderstats|website|calculator|todo|python|js|html|script)\b/.test(intent.t)) {
        return { text: wrap(
          "i can code that. what language and what should it do?",
          "I can code that. What language and what should it do?\n\nExample: “Make a Roblox coin script” or “Make a website landing page” or “Make a Python calculator”.",
          "Code request detected. Provide: language, desired function, and any existing code."
        )};
      }
      return { text: buildCodeReply(text + (lastUser ? "\n\nPrevious message: " + lastUser : ""), style) };
    }

    // Attachments
    if (attachments.length) {
      const names = attachments.map(a => a.name).join(', ');
      return { text: wrap(
        `i see ur file(s): **${names}**. what u want me to do with it — fix it, explain it, or rewrite it?`,
        `I see you uploaded: **${names}**.\n\nTell me what you want me to do with it — fix it, explain it, rewrite it, or turn it into something else.`,
        `Files received: **${names}**. Specify requested operation: fix, explain, rewrite, or transform.`
      )};
    }

    // Questions / explanations
    const known = answerQuestion(text, style);
    if (known) return { text: known };

    if (intent.asksExplain) {
      const cleaned = text.replace(/\?+$/, '').trim();
      return { text: wrap(
        `real talk, it depends. but basically: **${cleaned}** comes down to what you're trying to do.\n\ngive me a little more detail and i'll give u a straight answer.`,
        `Good question. Here’s the simple way to think about it:\n\n**${cleaned}**\n\n- The main idea depends on what you’re trying to do.\n- If you give me a bit more detail, I’ll give you a straight answer instead of a generic one.\n\nI can also turn this into code or an example.`,
        `Query: **${cleaned}**\n\nResponse requires additional context. Provide specific constraints or use case for a precise answer.`
      )};
    }

    // Yes/no follow-ups
    if (intent.saysYes && lastUser) {
      return { text: wrap("bet. give me the details and i'll make it.", "Bet. Tell me the details and I’ll make it.\n\nIf it’s code, tell me the language + what it should do.", "Affirmative. Provide required details to proceed.") };
    }
    if (intent.saysNo) {
      return { text: wrap("aight, what u want then?", "All good. What do you want instead?", "Negative acknowledged. Specify alternative request.") };
    }

    // Default chatty response (mirrors flow)
    if (style.hasSlang) {
      return { text: pickOne([
        `real${n}. ${text.length < 40 ? "i feel that." : "i hear u."} what u tryna do tho?`,
        `say less${n}. ${text.length < 40 ? "what's the plan?" : "tell me what u want me to do with that."}`,
        `bet${n}. i'm listening — u want code, an image, or just talking?`
      ]) };
    }
    if (style.robotic) {
      return { text: pickOne([
        `Input received: "${text.slice(0, 140)}${text.length > 140 ? '…' : ''}". Awaiting next instruction.`,
        `Acknowledged.${n ? ' User:' + n + '.' : ''} Message processed. Specify desired action: code generation, image generation, or information query.`,
        `Response: understood. Provide additional parameters if you require a specific output.`
      ]) };
    }
    // normal friendly
    const closers = [
      "What do you want to do with that?",
      "Want me to turn that into code, an image, or just talk it through?",
      "Tell me more and I’ll help.",
      "If you want, I can write code for it or make an image."
    ];
    return {
      text: `I hear you${n}. ${text.length < 80 ? "I'm with you." : "That makes sense."} ${pickOne(closers)}`
    };
  }
  // ---------- Markdown / code rendering ----------
  function renderMarkdown(text) {
    if (text == null) return '';
    let s = String(text).replace(/\r\n/g, '\n');
    const codeBlocks = [];
    s = s.replace(/```([a-zA-Z0-9_+\-#.]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push({ lang: (lang || 'code').trim(), code: code.replace(/\n$/, '') });
      return `\n%%CODEBLOCK_${idx}%%\n`;
    });
    s = escapeHtml(s);
    s = s.replace(/^### (.+)$/gm, '<h3>$1</h3>');
    s = s.replace(/^## (.+)$/gm, '<h2>$1</h2>');
    s = s.replace(/^# (.+)$/gm, '<h1>$1</h1>');
    s = s.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    s = s.replace(/(^|\n)((?:- .+(?:\n|$))+)/g, (m, lead, block) => {
      const items = block.trim().split('\n').map(line => line.replace(/^- /, '').trim()).filter(Boolean);
      return lead + '<ul>' + items.map(i => `<li>${i}</li>`).join('') + '</ul>';
    });
    s = s.replace(/(^|\n)((?:\d+\. .+(?:\n|$))+)/g, (m, lead, block) => {
      const items = block.trim().split('\n').map(line => line.replace(/^\d+\. /, '').trim()).filter(Boolean);
      return lead + '<ol>' + items.map(i => `<li>${i}</li>`).join('') + '</ol>';
    });
    s = s.split(/\n{2,}/).map(block => {
      const b = block.trim();
      if (!b) return '';
      if (/^<(h\d|ul|ol|pre|blockquote|div)/.test(b)) return b;
      if (b.includes('%%CODEBLOCK_')) return b;
      return '<p>' + b.replace(/\n/g, '<br>') + '</p>';
    }).join('\n');
    s = s.replace(/%%CODEBLOCK_(\d+)%%/g, (_, i) => {
      const block = codeBlocks[Number(i)];
      if (!block) return '';
      const lang = escapeHtml(block.lang || 'code');
      const code = escapeHtml(block.code);
      return `<div class="code-block"><div class="code-block-head"><span class="code-lang">${lang}</span><button class="code-copy-btn" data-copy-code type="button">Copy</button></div><pre class="code-pre"><code>${code}</code></pre></div>`;
    });
    return s;
  }

  function attachCodeCopyHandlers(container) {
    container.querySelectorAll('[data-copy-code]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wrap = btn.closest('.code-block');
        const code = wrap ? wrap.querySelector('code').textContent : '';
        try { await navigator.clipboard.writeText(code); btn.textContent = 'Copied!'; btn.classList.add('copied'); setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 1200); }
        catch { toast('Could not copy code.'); }
      });
    });
  }

  // ---------- Rendering ----------
  function renderChatList() {
    chatListEl.innerHTML = '';
    if (!state.chats.length) {
      const empty = document.createElement('div');
      empty.className = 'chat-list-empty';
      empty.textContent = 'No chats yet.';
      chatListEl.appendChild(empty);
      return;
    }
    for (const chat of state.chats) {
      const item = document.createElement('div');
      item.className = 'history-item' + (chat.id === state.activeChatId ? ' active' : '');
      item.tabIndex = 0;
      item.innerHTML = `<div class="history-title">${escapeHtml(chat.title || 'New chat')}</div>
        <button class="history-delete" title="Delete chat" aria-label="Delete chat" type="button">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="16" height="16"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>`;
      item.addEventListener('click', (e) => { if (e.target.closest('.history-delete')) return; setActiveChat(chat.id); });
      item.addEventListener('keydown', (e) => { if (e.key === 'Enter') setActiveChat(chat.id); });
      item.querySelector('.history-delete').addEventListener('click', (e) => { e.stopPropagation(); deleteChat(chat.id); });
      chatListEl.appendChild(item);
    }
  }

  function renderTopbar() { topbarTitle.textContent = activeChat().title || 'New chat'; }

  function makePexAvatar() {
    const avatar = document.createElement('div');
    avatar.className = 'avatar pex';
    avatar.innerHTML = `<div class="pex-avatar-wrap ${isGenerating ? 'generating' : ''}"><img src="logo.webp" alt="PEX" class="pex-avatar-img" /><span class="logo-breath-dot"></span></div>`;
    return avatar;
  }
  function makeUserAvatar() {
    const avatar = document.createElement('div');
    avatar.className = 'avatar user';
    const name = (state.settings.userName || 'You').trim();
    avatar.textContent = (name[0] || 'Y').toUpperCase();
    return avatar;
  }

  function buildMessageEl(msg, { streaming }) {
    const wrap = document.createElement('div');
    wrap.className = `message ${msg.role}`;
    wrap.dataset.id = msg.id;
    const avatar = msg.role === 'user' ? makeUserAvatar() : makePexAvatar();
    const body = document.createElement('div');
    body.className = 'bubble-wrap';
    const showTime = !!state.settings.showTimestamps;
    const name = msg.role === 'user' ? (state.settings.userName || 'You') : 'PEX';
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.innerHTML = `<span class="msg-name">${escapeHtml(name)}</span>${showTime ? `<span class="msg-time">${escapeHtml(fmtTime(msg.createdAt))}</span>` : ''}`;

    const bubble = document.createElement('div');
    bubble.className = 'bubble';

    if (msg.role === 'user') {
      const text = document.createElement('div');
      text.textContent = msg.content || '';
      bubble.appendChild(text);
      if (msg.attachments && msg.attachments.length) {
        const list = document.createElement('div');
        list.style.marginTop = '10px'; list.style.display = 'flex'; list.style.flexWrap = 'wrap'; list.style.gap = '8px';
        for (const a of msg.attachments) {
          const chip = document.createElement('div');
          chip.className = 'attachment-chip';
          chip.textContent = a.name || 'file';
          list.appendChild(chip);
        }
        bubble.appendChild(list);
      }
    } else {
      if (streaming) {
        bubble.innerHTML = '<div class="thinking"><span></span><span></span><span></span></div>';
      } else {
        bubble.innerHTML = renderMarkdown(msg.content || '');
        if (msg.imageDataUrl) appendGeneratedImage(bubble, msg.imageDataUrl, msg.imageName || 'pex-image.png');
      }
    }

    body.appendChild(meta);
    body.appendChild(bubble);

    if (msg.role === 'assistant' && !streaming) {
      const actions = document.createElement('div');
      actions.className = 'msg-actions';
      actions.innerHTML = `
        <button class="msg-action-btn" data-action="copy" type="button">Copy</button>
        <button class="msg-action-btn" data-action="regen" type="button">Regenerate</button>`;
      actions.querySelector('[data-action="copy"]').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(msg.content || ''); toast('Copied.'); } catch { toast('Could not copy.'); }
      });
      actions.querySelector('[data-action="regen"]').addEventListener('click', () => regenerateLast());
      body.appendChild(actions);
      attachCodeCopyHandlers(bubble);
    }

    wrap.appendChild(avatar);
    wrap.appendChild(body);
    return wrap;
  }

  function appendGeneratedImage(container, dataUrl, name) {
    const wrap = document.createElement('div');
    wrap.style.marginTop = '14px';
    wrap.innerHTML = `
      <div style="border:1px solid rgba(255,255,255,0.1);border-radius:14px;overflow:hidden;background:#0c0f15;">
        <img src="${dataUrl}" alt="Generated image" style="width:100%;display:block;max-height:520px;object-fit:contain;background:#0c0f15;" />
        <div style="padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:10px;border-top:1px solid rgba(255,255,255,0.08);background:#171b24;">
          <span style="font-size:12px;color:#aab4c8;font-weight:600;">${escapeHtml(name || 'pex-image.png')}</span>
          <a href="${dataUrl}" download="${escapeHtml(name || 'pex-image.png')}" style="font-size:12px;color:#d7deea;text-decoration:none;background:rgba(255,255,255,0.06);padding:6px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.08);">Download</a>
        </div>
      </div>`;
    container.appendChild(wrap);
  }

  function renderMessages() {
    const chat = activeChat();
    messagesEl.innerHTML = '';
    if (!chat.messages.length) { emptyState.style.display = 'flex'; return; }
    emptyState.style.display = 'none';
    for (const msg of chat.messages) messagesEl.appendChild(buildMessageEl(msg, { streaming: false }));
    scrollToBottom(false);
  }

  function renderAll() { renderChatList(); renderTopbar(); renderMessages(); autoResize(); }

  // ---------- Attachments ----------
  function renderAttachments() {
    attachmentsEl.innerHTML = '';
    pendingAttachments.forEach((a, i) => {
      const chip = document.createElement('div');
      chip.className = 'attachment-chip';
      chip.innerHTML = `<span class="attachment-chip-name" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</span>
        <button class="attachment-remove" data-remove-att type="button" aria-label="Remove attachment">Ã—</button>`;
      chip.querySelector('[data-remove-att]').addEventListener('click', () => { pendingAttachments.splice(i, 1); renderAttachments(); });
      attachmentsEl.appendChild(chip);
    });
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).slice(0, 6);
    for (const file of files) {
      if (file.size > 4 * 1024 * 1024) { toast(`${file.name} is too big (max 4MB).`); continue; }
      const isImage = file.type.startsWith('image/');
      const isText = /\.(txt|md|markdown|js|ts|tsx|jsx|json|html|css|py|lua|luau|rb|java|c|cpp|cs|php|xml|yaml|yml|sql|sh|bat|ps1)$/i.test(file.name) || file.type.startsWith('text/');
      const att = { id: uid(), name: file.name, type: file.type || 'application/octet-stream', size: file.size };
      if (isImage || isText) {
        att.dataUrl = await readFileAsDataURL(file);
        if (isText) { try { att.textContent = await file.text(); } catch {} }
      }
      pendingAttachments.push(att);
    }
    renderAttachments();
  }
  function readFileAsDataURL(file) { return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => resolve(null); r.readAsDataURL(file); }); }

  // ---------- Send / generate ----------
  function typeText(el, text, done) {
    let i = 0;
    el.innerHTML = '';
    const cursor = document.createElement('span');
    cursor.className = 'cursor';
    el.appendChild(cursor);
    const speed = 12;
    let stopped = false;
    function tick() {
      if (stopped) return;
      let added = 0;
      while (i < text.length && added < 2) { cursor.before(document.createTextNode(text[i])); i++; added++; }
      scrollToBottom(false);
      if (i < text.length) { abortTyping = { stop: () => { stopped = true; cursor.remove(); done(true); } }; setTimeout(tick, speed); }
      else { cursor.remove(); abortTyping = null; done(false); }
    }
    tick();
    return () => { stopped = true; cursor.remove(); };
  }

  async function sendMessage() {
    if (isGenerating) { stopGeneration(); return; }
    const text = userInput.value.trim();
    if (!text && pendingAttachments.length === 0) return;

    const chat = activeChat();
    const attachments = pendingAttachments.map(a => ({ name: a.name, type: a.type, size: a.size, dataUrl: a.dataUrl, textContent: a.textContent }));
    addMessageToState('user', text || (attachments.length ? `[Sent ${attachments.length} attachment(s)]` : ''), attachments);
    pendingAttachments = [];
    renderAttachments();
    userInput.value = '';
    autoResize();
    renderChatList();
    renderTopbar();
    renderMessages();

    const assistantMsg = addMessageToState('assistant', '', []);
    const shell = buildMessageEl(assistantMsg, { streaming: true });
    messagesEl.appendChild(shell);
    scrollToBottom();
    setGenerating(true);

    const bubble = shell.querySelector('.bubble');
    await new Promise(r => setTimeout(r, 350 + Math.random() * 450));

    if (!isGenerating) {
      const c = activeChat();
      if (c.messages.length && c.messages[c.messages.length-1].role === 'assistant' && !c.messages[c.messages.length-1].content) { c.messages.pop(); saveState(); }
      shell.remove(); setGenerating(false); return;
    }

    const result = await getPexReply(text || 'Please look at my attached file(s) and help me.', { attachments });
    const reply = typeof result === 'string' ? result : (result && result.text ? result.text : String(result || ''));
    const imageDataUrl = result && result.imageDataUrl ? result.imageDataUrl : null;
    const imageName = result && result.imageName ? result.imageName : null;

    bubble.innerHTML = '';
    typeText(bubble, reply, (wasStopped) => {
      const partial = bubble.textContent || '';
      const finalText = wasStopped ? (partial || reply) : reply;
      const chatNow = activeChat();
      for (let i = chatNow.messages.length - 1; i >= 0; i--) {
        if (chatNow.messages[i].id === assistantMsg.id) {
          chatNow.messages[i].content = finalText;
          if (imageDataUrl) { chatNow.messages[i].imageDataUrl = imageDataUrl; chatNow.messages[i].imageName = imageName || 'pex-image.png'; }
          break;
        }
      }
      chatNow.updatedAt = nowISO(); saveState();
      bubble.innerHTML = renderMarkdown(finalText);
      if (imageDataUrl) appendGeneratedImage(bubble, imageDataUrl, imageName || 'pex-image.png');
      attachCodeCopyHandlers(bubble.parentElement);
      shell.querySelectorAll('.pex-avatar-wrap').forEach(el => el.classList.remove('generating'));
      const actions = document.createElement('div');
      actions.className = 'msg-actions';
      actions.innerHTML = `
        <button class="msg-action-btn" data-action="copy" type="button">Copy</button>
        <button class="msg-action-btn" data-action="regen" type="button">Regenerate</button>`;
      actions.querySelector('[data-action="copy"]').addEventListener('click', async () => { try { await navigator.clipboard.writeText(finalText); toast('Copied.'); } catch { toast('Could not copy.'); } });
      actions.querySelector('[data-action="regen"]').addEventListener('click', () => regenerateLast());
      bubble.parentElement.appendChild(actions);
      setGenerating(false); scrollToBottom(); renderChatList();
    });
  }

  function regenerateLast() {
    if (isGenerating) { toast('Wait for the current response to finish.'); return; }
    const chat = activeChat();
    let lastUser = null;
    for (let i = chat.messages.length - 1; i >= 0; i--) { if (chat.messages[i].role === 'user') { lastUser = chat.messages[i]; break; } }
    if (!lastUser) { toast('Nothing to regenerate yet.'); return; }
    while (chat.messages.length && chat.messages[chat.messages.length - 1].role === 'assistant') chat.messages.pop();
    saveState(); renderAll();
    (async () => {
      emptyState.style.display = 'none';
      const assistantMsg = addMessageToState('assistant', '', []);
      const shell = buildMessageEl(assistantMsg, { streaming: true });
      messagesEl.appendChild(shell); scrollToBottom(); setGenerating(true);
      const bubble = shell.querySelector('.bubble');
      await new Promise(r => setTimeout(r, 350 + Math.random() * 450));
      if (!isGenerating) { const c = activeChat(); if (c.messages.length && c.messages[c.messages.length-1].role === 'assistant' && !c.messages[c.messages.length-1].content) { c.messages.pop(); saveState(); } shell.remove(); setGenerating(false); return; }
      const result = await getPexReply(lastUser.content || '', { attachments: lastUser.attachments || [] });
      const reply = typeof result === 'string' ? result : (result && result.text ? result.text : String(result || ''));
      const imageDataUrl = result && result.imageDataUrl ? result.imageDataUrl : null;
      const imageName = result && result.imageName ? result.imageName : null;
      bubble.innerHTML = '';
      typeText(bubble, reply, () => {
        const chatNow = activeChat();
        for (let i = chatNow.messages.length - 1; i >= 0; i--) {
          if (chatNow.messages[i].id === assistantMsg.id) {
            chatNow.messages[i].content = reply;
            if (imageDataUrl) { chatNow.messages[i].imageDataUrl = imageDataUrl; chatNow.messages[i].imageName = imageName || 'pex-image.png'; }
            break;
          }
        }
        chatNow.updatedAt = nowISO(); saveState();
        bubble.innerHTML = renderMarkdown(reply);
        if (imageDataUrl) appendGeneratedImage(bubble, imageDataUrl, imageName || 'pex-image.png');
        attachCodeCopyHandlers(bubble.parentElement);
        shell.querySelectorAll('.pex-avatar-wrap').forEach(el => el.classList.remove('generating'));
        const actions = document.createElement('div');
        actions.className = 'msg-actions';
        actions.innerHTML = `
          <button class="msg-action-btn" data-action="copy" type="button">Copy</button>
          <button class="msg-action-btn" data-action="regen" type="button">Regenerate</button>`;
        actions.querySelector('[data-action="copy"]').addEventListener('click', async () => { try { await navigator.clipboard.writeText(reply); toast('Copied.'); } catch { toast('Could not copy.'); } });
        actions.querySelector('[data-action="regen"]').addEventListener('click', () => regenerateLast());
        bubble.parentElement.appendChild(actions);
        setGenerating(false); scrollToBottom(); renderChatList();
      });
    })();
  }

  function stopGeneration() {
    if (abortTyping && typeof abortTyping.stop === 'function') { abortTyping.stop(); abortTyping = null; }
    setGenerating(false);
  }

  // ---------- Settings ----------
  function openSettings() {
    document.getElementById('settingUserName').value = state.settings.userName || '';
    document.getElementById('settingEnterSend').checked = !!state.settings.enterToSend;
    document.getElementById('settingShowTimestamps').checked = !!state.settings.showTimestamps;
    if (modelSelect) modelSelect.value = 'pex-1';
    settingsModal.classList.add('open');
  }
  function closeModal(el) { if (el) el.classList.remove('open'); }
  function saveSettings() {
    state.settings.userName = document.getElementById('settingUserName').value.trim() || 'You';
    state.settings.enterToSend = document.getElementById('settingEnterSend').checked;
    state.settings.showTimestamps = document.getElementById('settingShowTimestamps').checked;
    saveState(); renderAll(); closeModal(settingsModal); toast('Settings saved.');
  }
  function exportChat() {
    const chat = activeChat();
    const lines = [`# ${chat.title || 'PEX Chat'}`, ''];
    for (const m of chat.messages) { lines.push(`## ${m.role === 'user' ? (state.settings.userName || 'You') : 'PEX'}`); lines.push(''); lines.push(m.content || ''); if (m.imageDataUrl) lines.push('[Generated image attached in app]'); lines.push(''); }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = (chat.title || 'pex-chat').replace(/[^a-z0-9-_ ]/gi, '').slice(0, 40).trim().replace(/\s+/g, '-') + '.md';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast('Chat exported.');
  }
  function clearLocalData() {
    if (!confirm('Clear all PEX local data (chats and settings)?')) return;
    localStorage.removeItem(STORAGE_KEY); localStorage.removeItem('pex_ai_v2'); localStorage.removeItem('pex_ai_v1');
    state = defaultState(); pendingAttachments = []; renderAll(); closeModal(settingsModal); toast('Local data cleared.');
  }

  // ---------- Sidebar mobile ----------
  function closeSidebarMobile() { sidebar.classList.remove('open'); if (sidebarOverlay) sidebarOverlay.classList.remove('open'); }
  function openSidebarMobile() { sidebar.classList.add('open'); if (sidebarOverlay) sidebarOverlay.classList.add('open'); }

  // ---------- Events ----------
  function bindEvents() {
    document.getElementById('newChatBtn').addEventListener('click', createNewChat);
    mobileMenuBtn.addEventListener('click', () => { if (sidebar.classList.contains('open')) closeSidebarMobile(); else openSidebarMobile(); });
    if (sidebarOverlay) sidebarOverlay.addEventListener('click', closeSidebarMobile);

    sendBtn.addEventListener('click', sendMessage);
    userInput.addEventListener('input', autoResize);
    userInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && state.settings.enterToSend) { e.preventDefault(); sendMessage(); }
    });

    document.getElementById('openSettingsBtn').addEventListener('click', () => { openSettings(); closeSidebarMobile(); });
    document.getElementById('closeSettingsBtn').addEventListener('click', () => closeModal(settingsModal));
    document.getElementById('saveSettingsBtn').addEventListener('click', saveSettings);
    document.getElementById('exportChatBtn').addEventListener('click', exportChat);
    document.getElementById('clearChatsBtn').addEventListener('click', clearLocalData);
    document.getElementById('clearDataBtn').addEventListener('click', () => { clearLocalData(); closeSidebarMobile(); });

    settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) closeModal(settingsModal); });

    document.querySelectorAll('[data-prompt]').forEach(btn => {
      btn.addEventListener('click', () => { userInput.value = btn.getAttribute('data-prompt') || ''; autoResize(); userInput.focus(); });
    });

    attachBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async (e) => { await handleFiles(e.target.files); fileInput.value = ''; });

    composer.addEventListener('dragover', (e) => { e.preventDefault(); composer.classList.add('dragover'); });
    composer.addEventListener('dragleave', () => composer.classList.remove('dragover'));
    composer.addEventListener('drop', async (e) => { e.preventDefault(); composer.classList.remove('dragover'); await handleFiles(e.dataTransfer.files); });

    window.addEventListener('resize', () => { if (window.innerWidth > 900) { sidebar.classList.remove('open'); if (sidebarOverlay) sidebarOverlay.classList.remove('open'); } });
  }

  // ---------- Init ----------
  renderAll();
  bindEvents();
  window.PEX = { state, createNewChat, clearLocalData };
})();
