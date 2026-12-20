import { Simulation, position, vehicles } from "./simulation.js";
import { legs } from "./test-road.js";
const names = [
  "Ready",
  "Ride requested",
  "Heading to pickup",
  "At Mati Baywalk",
  "On trip",
  "Test payment",
  "Ride settled",
  "Ride cancelled",
  "No drivers available",
];
const clock = (n) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
const cash = (n) => "₱" + n.toFixed(2);
export function mount(host, rate, policies) {
  host.innerHTML = `<style>
 .sim{padding:clamp(14px,4vw,28px);background:#24272b;border:1px solid #394137;border-radius:22px;display:grid;gap:16px;min-width:0}
 .sim :is(h2,p){margin:0}.sim h2{letter-spacing:-.04em;font-size:26px}
 .sim small{color:#b7c3ba}.sim strong{color:#b5d94c}
 .sim .row{display:flex;align-items:center;gap:9px;flex-wrap:wrap;justify-content:space-between}
 .sim label{display:grid;gap:6px;font-size:14px;color:#cdd4ca}
 .sim select,.sim input{width:100%;padding:12px;background:#272d29;color:white;border:1px solid #475148;border-radius:12px;font:inherit;min-width:0}
 .sim .fields{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}
 .sim canvas{width:100%;max-height:310px;border-radius:16px;background:#101512;object-fit:contain}
 .sim .panel{display:grid;gap:12px;overflow-wrap:anywhere}
 .sim [hidden]{display:none!important}.sim button{min-height:44px}
 .sim .chat{display:flex;gap:6px}.sim .chat input{flex:1}.sim .history{max-height:130px;overflow:auto}
 </style><div class="sim">
 <div class="row"><strong>TEST ONLY</strong><small>Private to this tab</small></div>
 <h2>Ride simulator</h2>
 <p>Mati Baywalk → Public Market · 1.48 km<br>Test messages, payments and ratings disappear when you reset or leave. No real riders are contacted.</p>
 <div class="fields">
 <label>Play as<select id="role"><option value="passenger">Passenger with bot driver</option><option value="driver">Driver with bot passenger</option><option value="watch">Watch both bots</option></select></label>
 <label>Speed<select id="speed"><option value="1">Realistic · 1×</option><option value="10">Accelerated · 10×</option></select></label>
 <label>Vehicle<select id="vehicle"><option>Car</option><option>Motorcycle</option><option>Pedicab</option></select></label>
 <label>Scenario<select id="scenario"><option value="normal">Normal trip</option><option value="traffic">Heavy traffic</option><option value="cancel">Bot declines or cancels</option><option value="none">No available driver</option></select></label>
 </div>
 <button class="primary" id="start">Start test ride</button>
 <div class="panel" hidden>
 <div class="row"><strong id="status" role="status"></strong><small id="elapsed"></small></div>
 <small id="meta"></small>
 <canvas width="760" height="410" aria-label="Simulated route from City Hall via Mati Baywalk to Public Market"></canvas>
 <div class="row"><span id="hint"></span><strong id="fare"></strong></div>
 <div id="actions" class="row"></div>
 <div class="history" role="log"></div>
 <div class="chat"><input maxlength="400" aria-label="Test message" placeholder="Message the bot"><button id="send">Send</button></div>
 <p id="error" role="alert"></p>
 <div class="row"><button id="pause">Pause</button><button id="reset">End & reset</button></div>
 </div>
 <small>Recorded road geometry · simulated GPS and traffic · OSRM / © <a style="color:inherit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>. Fares use the loaded tariff or pilot default. Admin session limits still apply.</small>
 </div>`;
  const $ = (q) => host.querySelector(q),
    canvas = $("canvas"),
    ctx = canvas.getContext("2d");
  const pt = ([x, y]) => [
    380 + (x - 126.21244) * 46000,
    205 - (y - 6.9533) * 46000,
  ];
  let sim,
    last,
    frame,
    previous = "";
  function map() {
    ctx.clearRect(0, 0, 760, 410);
    ctx.lineJoin = ctx.lineCap = "round";
    for (const [i, path] of legs.entries()) {
      ctx.beginPath();
      for (const p of path) ctx.lineTo(...pt(p));
      ctx.lineWidth = 15;
      ctx.strokeStyle = "#35423d";
      ctx.stroke();
      ctx.lineWidth = 7;
      ctx.strokeStyle =
        i === sim.leg
          ? sim.scenario === "traffic"
            ? "#ff856e"
            : "#b5d94c"
          : "#78958b";
      ctx.stroke();
    }
    for (const [label, p] of [
      ["Market", legs[1].at(-1)],
      ["Baywalk", legs[0].at(-1)],
      ["City Hall", legs[0][0]],
    ]) {
      const [x, y] = pt(p);
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = "600 26px system-ui";
      ctx.textAlign = x > 380 ? "right" : "left";
      ctx.fillText(label, x + (x > 380 ? -22 : 22), y + 8);
    }
    if (sim.d) {
      const [x, y] = pt(position(sim.leg, sim.fraction));
      ctx.beginPath();
      ctx.arc(x, y, 16, 0, Math.PI * 2);
      ctx.fillStyle = "#1595ed";
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = "white";
      ctx.stroke();
    }
  }
  function act(fn) {
    try {
      fn();
      $("#error").textContent = "";
      previous = "";
      render();
    } catch {
      $("#error").textContent =
        "Action unavailable. Check the ride stage or wait a moment before retrying.";
    }
  }
  function render() {
    const t = sim.trip,
      n = sim.next,
      s = t.s;
    $("#elapsed").textContent =
      clock(sim.time) + " simulated · " + sim.speed + "×";
    $("#hint").textContent = sim.paused
      ? "Paused"
      : n
        ? (n.auto ? "Bot " + n.actor : "Your turn") +
          " · " +
          n.label +
          (n.due > sim.age ? " in " + clock(Math.ceil(n.due - sim.age)) : "")
        : s === 6
          ? "Test receipt · " + t.stars + " stars"
          : "Test ended";
    map();
    const state = [
      s,
      t.offered,
      t.stars,
      sim.paused,
      n && sim.age >= n.due,
    ].join("/");
    if (state === previous) return;
    previous = state;
    $("#status").textContent = names[s];
    $("#fare").textContent =
      s >= 7 ? "No charge" : cash(t.fare) + " · test cash";
    $("#meta").textContent = [
      t.id,
      vehicles[t.v],
      sim.role === "watch" ? "Both bots" : "You as " + sim.role,
      sim.scenario === "traffic" ? "Heavy traffic" : "",
      t.receipt ? t.receipt.passenger + " with " + t.receipt.driver : "",
    ]
      .filter(Boolean)
      .join(" · ");
    $("#pause").hidden = !n;
    $("#pause").textContent = sim.paused ? "Resume" : "Pause";
    const actions = $("#actions");
    actions.replaceChildren();
    function button(label, op, stars) {
      const b = document.createElement("button");
      b.textContent = label;
      if (!["cancel", "skip"].includes(op)) b.className = "primary";
      b.onclick = () => act(() => sim.perform(sim.role, op, stars));
      actions.append(b);
    }
    if (!sim.paused && n && sim.role !== "watch") {
      if (!n.auto && sim.age >= n.due) {
        if (n.op === "review")
          for (let i = 1; i <= 5; i++) button(i + " ★", "review", i);
        else button(n.label, n.op);
      }
      if (s >= 1 && s <= 3)
        sim.role === "driver" && s === 1
          ? button("Decline", "skip")
          : button("Cancel ride", "cancel");
    }
    $(".chat").hidden = sim.paused || s < 2 || s > 5 || sim.role === "watch";
    const log = $(".history");
    log.replaceChildren();
    for (const msg of sim.log) {
      const line = document.createElement("p");
      line.textContent =
        (msg.from === sim.role ? "You" : "Bot " + msg.from) + " · " + msg.text;
      log.append(line);
    }
    log.scrollTop = log.scrollHeight;
  }
  function loop() {
    if (!host.isConnected) return;
    const now = performance.now();
    sim.tick((now - last) / 1000);
    last = now;
    render();
    if (sim.next && !sim.paused) frame = requestAnimationFrame(loop);
  }
  $("#start").onclick = () => {
    try {
      sim = new Simulation({
        rate,
        policies,
        role: $("#role").value,
        speed: Number($("#speed").value),
        scenario: $("#scenario").value,
        v: $("#vehicle").selectedIndex,
      });
    } catch {
      alert("Could not calculate the test fare. Check the selected tariff.");
      return;
    }
    $(".fields").hidden = $("#start").hidden = true;
    $(".panel").hidden = false;
    last = performance.now();
    previous = "";
    loop();
  };
  $("#reset").onclick = () => {
    cancelAnimationFrame(frame);
    mount(host, rate, policies);
  };
  $("#pause").onclick = () => {
    cancelAnimationFrame(frame);
    sim.paused = !sim.paused;
    last = performance.now();
    loop();
  };
  $("#send").onclick = () =>
    act(() => {
      const input = $(".chat input");
      sim.chat(sim.role, input.value);
      input.value = "";
    });
}
