export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const authHeader = request.headers.get("Authorization");
    const expectedAuth = `Bearer ${env.ADMIN_PASSWORD}`;

    // Verify password for all API routes
    if (url.pathname.startsWith("/api/")) {
      if (authHeader !== expectedAuth) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" }
        });
      }
    }

    // 1. GET all repairs
    if (url.pathname === "/api/repairs" && request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT * FROM repairs ORDER BY CASE WHEN status = 'In Repair' THEN 1 ELSE 2 END, id DESC"
      ).all();
      return Response.json(results);
    }

    // 2. ADD new repair
    if (url.pathname === "/api/repairs" && request.method === "POST") {
      const data = await request.json();
      await env.DB.prepare(
        "INSERT INTO repairs (client_name, client_phone, client_email, device, problem, price, status) VALUES (?, ?, ?, ?, ?, ?, 'In Repair')"
      )
        .bind(
          data.client_name,
          data.client_phone,
          data.client_email || "",
          data.device,
          data.problem,
          parseFloat(data.price) || 0
        )
        .run();
      return Response.json({ success: true });
    }

    // 3. MARK COMPLETE (Ready for Pickup) or Reopen
    if (url.pathname.startsWith("/api/repairs/") && request.method === "PATCH") {
      const id = url.pathname.split("/").pop();
      const { status } = await request.json();
      const completedAt = status === "Ready for Pickup" ? new Date().toISOString() : null;
      await env.DB.prepare(
        "UPDATE repairs SET status = ?, completed_at = ? WHERE id = ?"
      )
        .bind(status, completedAt, id)
        .run();
      return Response.json({ success: true });
    }

    // 4. DELETE a record
    if (url.pathname.startsWith("/api/repairs/") && request.method === "DELETE") {
      const id = url.pathname.split("/").pop();
      await env.DB.prepare("DELETE FROM repairs WHERE id = ?").bind(id).run();
      return Response.json({ success: true });
    }

    // 5. FULL BACKUP DOWNLOAD (JSON or CSV)
    if (url.pathname === "/api/backup" && request.method === "GET") {
      const format = url.searchParams.get("format") || "json";
      const { results } = await env.DB.prepare("SELECT * FROM repairs ORDER BY id ASC").all();
      const dateStr = new Date().toISOString().split("T")[0];

      if (format === "csv") {
        const headers = ["ID", "Name", "Phone", "Email", "Device", "Problem", "Price", "Status", "Created At", "Completed At"];
        const escapeCsv = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;
        const rows = results.map(r => [
          r.id, r.client_name, r.client_phone, r.client_email, r.device, r.problem, r.price, r.status, r.created_at, r.completed_at
        ].map(escapeCsv).join(","));
        const csvContent = [headers.join(","), ...rows].join("\n");

        return new Response(csvContent, {
          headers: {
            "Content-Type": "text/csv",
            "Content-Disposition": `attachment; filename="repair-shop-backup-${dateStr}.csv"`
          }
        });
      }

      return new Response(JSON.stringify(results, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="repair-shop-backup-${dateStr}.json"`
        }
      });
    }

    // 6. RESTORE FROM JSON BACKUP
    if (url.pathname === "/api/restore" && request.method === "POST") {
      const records = await request.json();
      if (!Array.isArray(records)) {
        return new Response("Invalid backup file", { status: 400 });
      }
      const stmt = env.DB.prepare(
        "INSERT INTO repairs (client_name, client_phone, client_email, device, problem, price, status, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      );
      const batch = records.map(r =>
        stmt.bind(
          r.client_name,
          r.client_phone,
          r.client_email || "",
          r.device,
          r.problem,
          parseFloat(r.price) || 0,
          r.status || "In Repair",
          r.created_at || new Date().toISOString(),
          r.completed_at || null
        )
      );
      await env.DB.batch(batch);
      return Response.json({ success: true, count: records.length });
    }

    // SERVE THE WEBSITE HTML
    return new Response(HTML_PAGE, {
      headers: { "Content-Type": "text/html;charset=UTF-8" }
    });
  }
};

const HTML_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Repair Shop Manager</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { background: #f3f4f6; color: #111827; margin: 0; padding: 20px; }
    .container { max-width: 1100px; margin: 0 auto; }
    .card { background: #fff; border-radius: 10px; padding: 20px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); margin-bottom: 20px; }
    h1, h2 { margin-top: 0; }
    .header-bar { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
    .grid-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
    input, textarea { width: 100%; padding: 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 14px; }
    button { cursor: pointer; border: none; border-radius: 6px; padding: 10px 16px; font-weight: 600; font-size: 14px; }
    .btn-primary { background: #2563eb; color: white; }
    .btn-primary:hover { background: #1d4ed8; }
    .btn-success { background: #16a34a; color: white; }
    .btn-success:hover { background: #15803d; }
    .btn-secondary { background: #4b5563; color: white; }
    .btn-danger { background: #dc2626; color: white; padding: 6px 10px; font-size: 12px; }
    .badge { padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; display: inline-block; }
    .badge-repair { background: #fef3c7; color: #92400e; }
    .badge-ready { background: #dcfce7; color: #166534; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th, td { text-align: left; padding: 12px; border-bottom: 1px solid #e5e7eb; font-size: 14px; }
    th { background: #f9fafb; font-weight: 600; }
    .hidden { display: none; }
    .actions { display: flex; gap: 6px; flex-wrap: wrap; }
    @media (max-width: 768px) {
      table, thead, tbody, th, td, tr { display: block; }
      thead { display: none; }
      tr { border: 1px solid #e5e7eb; border-radius: 8px; margin-bottom: 12px; padding: 10px; background: #fff; }
      td { border: none; padding: 6px 0; }
    }
  </style>
</head>
<body>
  <div class="container">
    <!-- LOGIN BOX -->
    <div id="loginBox" class="card" style="max-width: 400px; margin: 80px auto;">
      <h2>Repair Shop Login</h2>
      <p style="color:#6b7280; font-size:14px;">Enter your admin password to manage repairs.</p>
      <input type="password" id="passwordInput" placeholder="Admin Password" style="margin-bottom:12px;" />
      <button class="btn-primary" style="width:100%;" onclick="login()">Unlock Dashboard</button>
      <p id="loginError" style="color:#dc2626; font-size:13px; margin-top:8px;"></p>
    </div>

    <!-- MAIN APP -->
    <div id="appBox" class="hidden">
      <div class="card header-bar">
        <div>
          <h1 style="margin-bottom:4px;">Repair Shop Dashboard</h1>
          <span style="color:#6b7280; font-size:14px;">Manage client devices & download backups</span>
        </div>
        <div class="actions">
          <button class="btn-secondary" onclick="downloadBackup('csv')">Backup Excel (CSV)</button>
          <button class="btn-secondary" onclick="downloadBackup('json')">Backup Full (JSON)</button>
          <label class="btn-secondary" style="display:inline-block; cursor:pointer;">
            Restore JSON
            <input type="file" id="restoreFile" accept=".json" class="hidden" onchange="restoreBackup(event)" />
          </label>
          <button class="btn-danger" onclick="logout()">Lock</button>
        </div>
      </div>

      <!-- NEW REPAIR FORM -->
      <div class="card">
        <h2>New Device Intake</h2>
        <form id="repairForm" onsubmit="addRepair(event)">
          <div class="grid-form">
            <input type="text" id="client_name" placeholder="Client Full Name *" required />
            <input type="tel" id="client_phone" placeholder="Phone Number *" required />
            <input type="email" id="client_email" placeholder="Email Address (optional)" />
            <input type="text" id="device" placeholder="Device (e.g. iPhone 14 Pro) *" required />
            <input type="number" step="0.01" id="price" placeholder="Price ($) *" required />
          </div>
          <div style="margin-top:12px;">
            <textarea id="problem" rows="2" placeholder="Describe the problem with the device *" required></textarea>
          </div>
          <button type="submit" class="btn-primary" style="margin-top:12px;">+ Put On Repair</button>
        </form>
      </div>

      <!-- SEARCH & LIST -->
      <div class="card">
        <div class="header-bar" style="margin-bottom:12px;">
          <h2 style="margin:0;">Repair Queue (<span id="count">0</span>)</h2>
          <input type="text" id="searchInput" placeholder="Search name, phone, device..." style="max-width:280px;" oninput="renderTable()" />
        </div>
        <table>
          <thead>
            <tr>
              <th>Client</th>
              <th>Contact</th>
              <th>Device & Problem</th>
              <th>Price</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="repairsTable"></tbody>
        </table>
      </div>
    </div>
  </div>

  <script>
    let allRepairs = [];

    function getToken() {
      return localStorage.getItem("shop_pass") || "";
    }

    async function login() {
      const pass = document.getElementById("passwordInput").value;
      localStorage.setItem("shop_pass", pass);
      const ok = await loadRepairs();
      if (!ok) {
        document.getElementById("loginError").innerText = "Wrong password.";
        localStorage.removeItem("shop_pass");
      }
    }

    function logout() {
      localStorage.removeItem("shop_pass");
      location.reload();
    }

    async function loadRepairs() {
      const res = await fetch("/api/repairs", {
        headers: { "Authorization": "Bearer " + getToken() }
      });
      if (res.status === 401) {
        document.getElementById("loginBox").classList.remove("hidden");
        document.getElementById("appBox").classList.add("hidden");
        return false;
      }
      allRepairs = await res.json();
      document.getElementById("loginBox").classList.add("hidden");
      document.getElementById("appBox").classList.remove("hidden");
      renderTable();
      return true;
    }

    async function addRepair(e) {
      e.preventDefault();
      const payload = {
        client_name: document.getElementById("client_name").value,
        client_phone: document.getElementById("client_phone").value,
        client_email: document.getElementById("client_email").value,
        device: document.getElementById("device").value,
        problem: document.getElementById("problem").value,
        price: document.getElementById("price").value
      };
      await fetch("/api/repairs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + getToken()
        },
        body: JSON.stringify(payload)
      });
      document.getElementById("repairForm").reset();
      loadRepairs();
    }

    async function updateStatus(id, newStatus) {
      await fetch("/api/repairs/" + id, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + getToken()
        },
        body: JSON.stringify({ status: newStatus })
      });
      loadRepairs();
    }

    async function deleteRepair(id) {
      if (!confirm("Delete this client record permanently?")) return;
      await fetch("/api/repairs/" + id, {
        method: "DELETE",
        headers: { "Authorization": "Bearer " + getToken() }
      });
      loadRepairs();
    }

    async function downloadBackup(format) {
      const res = await fetch("/api/backup?format=" + format, {
        headers: { "Authorization": "Bearer " + getToken() }
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const dateStr = new Date().toISOString().split("T")[0];
      a.href = url;
      a.download = \`repair-shop-backup-\${dateStr}.\${format}\`;
      a.click();
    }

    async function restoreBackup(event) {
      const file = event.target.files[0];
      if (!file) return;
      if (!confirm("Import all records from this backup file into your database?")) return;
      const text = await file.text();
      const res = await fetch("/api/restore", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + getToken()
        },
        body: text
      });
      if (res.ok) {
        alert("Backup restored successfully!");
        loadRepairs();
      } else {
        alert("Failed to restore backup file.");
      }
      event.target.value = "";
    }

    function renderTable() {
      const q = document.getElementById("searchInput").value.toLowerCase();
      const filtered = allRepairs.filter(r =>
        r.client_name.toLowerCase().includes(q) ||
        r.client_phone.toLowerCase().includes(q) ||
        r.device.toLowerCase().includes(q) ||
        r.problem.toLowerCase().includes(q)
      );
      document.getElementById("count").innerText = filtered.length;
      const tbody = document.getElementById("repairsTable");
      tbody.innerHTML = filtered.map(r => {
        const isRepair = r.status === "In Repair";
        return \`
          <tr>
            <td><strong>\${escapeHtml(r.client_name)}</strong><br><small style="color:#6b7280">#\${r.id}</small></td>
            <td>\${escapeHtml(r.client_phone)}<br><small style="color:#6b7280">\${escapeHtml(r.client_email || "")}</small></td>
            <td><strong>\${escapeHtml(r.device)}</strong><br><span style="color:#374151">\${escapeHtml(r.problem)}</span></td>
            <td><strong>$\${Number(r.price).toFixed(2)}</strong></td>
            <td><span class="badge \${isRepair ? 'badge-repair' : 'badge-ready'}">\${r.status}</span></td>
            <td class="actions">
              \${isRepair
                ? \`<button class="btn-success" onclick="updateStatus(\${r.id}, 'Ready for Pickup')">Complete (Ready for Pickup)</button>\`
                : \`<button class="btn-secondary" onclick="updateStatus(\${r.id}, 'In Repair')">Back to Repair</button>\`
              }
              <button class="btn-danger" onclick="deleteRepair(\${r.id})">Delete</button>
            </td>
          </tr>
        \`;
      }).join("");
    }

    function escapeHtml(str) {
      return String(str).replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
    }

    if (getToken()) loadRepairs();
  </script>
</body>
</html>`;
