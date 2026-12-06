from common import *
import subprocess, json, urllib.request
def run(key):
    subprocess.run(["bash","start.sh","TEST_ACCOUNTS=1","BACKUP_KEY=k",f"DEEPSEEK_API_KEY={key}","DEEPSEEK_BASE_URL=http://localhost:4999","GEMINI_API_KEY=gem"],capture_output=True)
    gv=login("giaovien"); return gv
gv=run("tot")
st,r=gv.call("POST","/api/chat",{"messages":[{"role":"user","content":"Chào bạn"}]})
chk("DeepSeek: trả lời câu thường", st==200 and "trợ lý thiết bị" in r.get("reply",""), r)
st,r=gv.call("POST","/api/chat",{"messages":[{"role":"user","content":"Tìm thiết bị máy chiếu"}]})
chk("DeepSeek: gọi công cụ tra thiết bị rồi trả lời", st==200 and r.get("reply","").startswith("Kết quả tra cứu:"), r)
st,r=gv.call("POST","/api/chat",{"messages":[{"role":"user","content":"Thời tiết hôm nay?"}]})
chk("DeepSeek: câu ngoài phạm vi -> câu từ chối cố định", st==200 and "nằm ngoài khả năng" in r.get("reply",""), r)
lg=[x for x in json.load(urllib.request.urlopen("http://localhost:4999/__log")) if "messages" in x]
req=lg[-3]
chk("gửi đúng model, tắt suy nghĩ, có tools", req["model"]=="deepseek-flash" and req["thinking"]=={"type":"disabled"} and len(req["tools"])>=3 and req["messages"][0]["role"]=="system", {k:req.get(k) for k in ("model","thinking")})
req2=next(x for x in reversed(lg) if x["messages"][-1]["role"]=="tool")
chk("lượt 2 gửi lại tool_calls + kết quả công cụ", req2["messages"][-2].get("tool_calls") and req2["messages"][-1]["role"]=="tool" and req2["messages"][-1]["tool_call_id"]=="call_1")
gv=run("sai"); st,r=gv.call("POST","/api/chat",{"messages":[{"role":"user","content":"Chào"}]})
chk("khóa sai -> báo khóa không hợp lệ", st==503 and "không hợp lệ" in r.get("error",""), r)
gv=run("hettien"); st,r=gv.call("POST","/api/chat",{"messages":[{"role":"user","content":"Chào"}]})
chk("hết tiền -> báo nạp thêm", st==503 and "hết tiền" in r.get("error",""), r)
qt=login("quantri"); st,r=qt.call("GET","/api/admin/status")
items=[c for c in json.dumps(r,ensure_ascii=False).split('"') if "Trợ lý AI" in c]
chk("trang trạng thái nhận DEEPSEEK_API_KEY", any("DEEPSEEK" in c for c in items), items)
done()
