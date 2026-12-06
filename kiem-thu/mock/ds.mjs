import http from "http";
const log = [];
http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    const j = JSON.parse(b || "{}"); log.push(j);
    const auth = req.headers.authorization || "";
    const send = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.url === "/__log") return send(200, log);
    if (auth === "Bearer sai") return send(401, { error: { message: "Authentication Fails" } });
    if (auth === "Bearer hettien") return send(402, { error: { message: "Insufficient Balance" } });
    const last = j.messages.at(-1);
    if (last.role === "user" && /thiết bị/i.test(last.content))
      return send(200, { choices: [{ message: { role: "assistant", content: "", tool_calls: [{ id: "call_1", type: "function", function: { name: j.tools[0].function.name, arguments: JSON.stringify({ query: "máy chiếu" }) } }] } }] });
    if (last.role === "tool") return send(200, { choices: [{ message: { role: "assistant", content: "Kết quả tra cứu: " + last.content.slice(0, 80) } }] });
    if (/thời tiết/i.test(last.content)) return send(200, { choices: [{ message: { role: "assistant", content: "[NGOAI_PHAM_VI]" } }] });
    send(200, { choices: [{ message: { role: "assistant", content: "Xin chào, mình là trợ lý thiết bị." } }] });
  });
}).listen(4999, () => console.log("mock ready"));
