# Pi-Motion Arcade 系統架構與通訊協定

2026-12-17 核對遊戲版本 `f48c232` 和 Pi 實機部署。遊戲啟動、操作及計分規則見 [README](README.md)。本文區分主專案、Pi 額外安裝的服務，以及仍待驗證的項目。

## 1. 器材與硬體條件定案（1A / 2A / 3A — 零額外採購）

| 決定項目 | 定案內容 | 說明 |
| :--- | :--- | :--- |
| **鏡頭（1A）** | **玩家筆電內建鏡頭或外接 USB 鏡頭**（已實測外接 `HD Web Camera`，支援最高 1080p @ 30fps） | 鏡頭皆插在筆電端由瀏覽器直接切換取用，樹莓派不接任何鏡頭 |
| **額外硬體（2A）** | **不接任何 GPIO 電子零件** | 以 Linux 系統管理、網路與遊戲軟體為主 |
| **顯示方式（3A）** | **玩家各自使用筆電螢幕** | 樹莓派不接外接螢幕，純當 Headless Linux 伺服器 |
| **現有核心設備** | Raspberry Pi 3 Model B、電源、16G SD 卡、組員筆電、外接 USB 鏡頭（`HD Web Camera`）、Wi-Fi/熱點 | 額外硬體花費 **\$0** |

---


## 2. 連線架構

兩款遊戲都由瀏覽器處理攝影機、姿態辨識及動畫。鍵盤模式可不開鏡頭。Pi 提供網頁、房間與資料庫，管理者的筆電不用常駐。兩個入口同時指向同一套遊戲服務，允許不同入口的玩家用同一邀請碼加入房間。

```mermaid
flowchart LR
    A["有權限的 Tailscale 裝置"] -->|HTTPS / WSS| S["私人 Serve 443"]
    B["公開網路玩家"] -->|HTTPS / WSS| F["公開 Funnel 8443"]
    subgraph PI["Raspberry Pi 3B"]
        S --> N["主 Nginx · 127.0.0.1:8000"]
        F --> G["公開 Nginx · 127.0.0.1:8081"]
        G -->|僅允許遊戲相關路徑| N
        N -->|API / WebSocket| API["FastAPI · 雙人房間與結算"]
        API --> DB["SQLite · 玩家、頭像、戰績"]
    end
```

主專案的 `docker-compose.yml` 啟動 Nginx 與 FastAPI。Nginx 提供靜態資源，將 `/api/` 與 `/ws/` 轉送至 Docker 內網的 `api:8000`。FastAPI 沒有直接對主機發布連接埠。Compose 設定 API 記憶體上限為 256 MiB，實際限制取決於主機支援。兩個容器都設定 `restart: always`。

Pi 另行部署公開代理與 Wi-Fi 恢復服務。更新主專案不會同步這兩項設定。公開代理透過 `compose-live_default` 網路連到主 Nginx。若在其他主機重建，需要核對網路名稱和 `nginx` 別名。

<a id="public-access"></a>
## 3. 公開入口允許的路徑

Tailscale Serve 的私人 443 供獲授權的裝置使用。只有 8443 啟用 Funnel，外部玩家不必安裝 Tailscale。公開代理預設回傳 404，依下表放行。請勿讓 Funnel 直接連到 8000。

| 類別 | 方法與路徑 | 用途 |
| --- | --- | --- |
| 網頁 | GET 或 HEAD 請求 `/`、`/index.html`、`/boxing.html`、`/js/dino/index.html`、`/arcade/records.html` | 大廳、遊戲、排行榜與戰績 |
| 靜態檔 | GET 或 HEAD，限 `arcade`、`boxing`、`js`、`js/dino`、`js/dino/js` 下符合檔名規則的 CSS、JS、WebP、PNG、SVG、TTF | 新增目錄或副檔名時要同步測試 |
| 玩家 | `PUT /api/player`、`GET /api/me`、`GET` 或 `PUT /api/me/boxer` | 設定暱稱、查個人戰績、讀寫角色 |
| 排名 | `GET /api/leaderboard`、`POST /api/dino/solo` | 查榜、恐龍單人開局與分段驗證 |
| 遊戲 | `/ws/boxing`、`/ws/dino` | GET 升級為 WebSocket，檢查 Origin 與 HTTPS 主機及埠號相符 |

- 公開代理限制請求本文為 64 KiB。全站 API 和 WebSocket 握手共用每秒 12 次、突發額度 24。靜態請求每秒 60 次、突發額度 100。遊戲 WebSocket 合計上限 24 條。此上限由兩款遊戲共用。
- 驗收時，公開 `/api/health`、`/motion.html`、`/ws/poc`、`/docs` 和 `/openapi.json` 應回 404。未帶身分查詢 `/api/me?mode=boxing` 應回 401。跨站遊戲 WebSocket 應回 403。
- 在已連 Tailscale 的筆電上直接開網址可能走私人路徑。測試 Funnel 時應另用外網裝置或核對實際連線的公開位址。確認 `tailscale serve status --json` 只有 8443 允許 Funnel。

## 4. 玩家身分與持久化

瀏覽器以 `localStorage` 保存隨機身分，HTTP 個人資料請求帶 `Authorization: Bearer <token>`。伺服器使用 token 的 SHA-256 摘要識別玩家。同名不代表同一人，改名沿用原身分。443 和 8443 的瀏覽器儲存空間分開，無法只靠暱稱取回另一入口的戰績。

- [backend/records.py](backend/records.py) 管理 SQLite。開發環境預設 `data/arcade.db`，正式環境為 `/app/data/arcade.db`，掛載在 `compose-live_data`。回退程式映像不會回退資料庫。
- 玩家保存最新的 32×32 RGBA 畫作、自選拳手及 CPU 角色。排行榜和歷史戰績都顯示最新頭像。連線對戰另交換角色和 PNG 貼圖。
- 查榜與查個人戰績都要指定 `mode=boxing`、`solo` 或 `online`。恐龍榜支援 `by=time` 和 `by=score`。線上對戰須由兩個不同的已登記身分正常結算才記錄。
- 房間與進行中的對局保存在 FastAPI 程序記憶體。重啟會中斷連線，已寫入資料卷的戰績可保留。部署前應確認 `room_players` 和 `active_ws_clients` 都是 0。

## 5. WebSocket 房間流程

路由和訊息格式以 [backend/rooms.py](backend/rooms.py) 為準。用目前網站的主機與埠號連線，HTTPS 對應 WSS，本機 HTTP 對應 WS。邀請碼與身分放在 JSON 訊息中，網址只包含遊戲路徑。

1. 房主送出 `{"type":"create"}`，另一位玩家在同一遊戲送出 `{"type":"join","code":"0123"}`。可附加 `token` 以使用已登記玩家身分。邀請碼保留為四位數字字串。
2. 雙方各收到 `room`，內含 `code` 與 `seat`。房主座位為 0，加入者為 1。房主另收到 `peer_joined`。
3. 拳擊滿房即開始倒數。恐龍兩人各送 `ready` 後才倒數。伺服器送出 `start`，含 `countdown`、`names` 與拳擊的 `state` 或恐龍的 `seed`。
4. 正常結束後雙方都送 `rematch` 才開始下一局。對方離線會收到 `peer_left`。可用 `ping` 和 `pong` 測往返時間。

### 拳擊 · `/ws/boxing`

- 前端用 `character` 和 `face_texture` 交換造型。對戰送 `action`，值為 `PUNCH_L`、`PUNCH_R`、`GUARD` 或 `IDLE`。測試頁可辨認 `LEAN_L` 和 `LEAN_R`，正式對戰未加入側閃判定。
- 體感以手腕和同側肩膀的高度判斷出拳、收拳與雙手格擋。左右拳共用 0.5 秒冷卻。線上每拳耗 10 點體力，命中扣 10 點血。格擋每秒耗 8 點體力，擋下攻擊免傷並另耗 30 點體力。
- 線上每局 60 秒，伺服器計算血量、體力與勝負，傳送 `state`、`hit` 與 `game_over`。單人對練由瀏覽器計算，線上不能暫停。

### 恐龍 · `/ws/dino`

- 瀏覽器本地執行跳躍、蹲下與碰撞，支援 150 毫秒起跳緩衝。雙方依相同種子產生障礙物，獨立抽取道具。每人每局可用 52 枚金幣復活一次。
- 伺服器轉送 `input`、`snap`、`profile`。雙方都送出 `dead` 後，以存活時間的十分之一秒數比較，再比實際收集金幣數，仍相同則平手。結果以 `over` 回傳。
- 排行榜分數為 `ticks + (coins + bonus) × 10`。復活花費不會扣掉累計收集量。單人和線上模式都由 [dino.py](backend/dino.py) 重算存活時間、碰撞、金幣、道具與復活。線上對手的即時畫面仍使用轉送的狀態，結算只採用重算結果。
- 單人開局以 `POST /api/dino/solo` 送出 `{"action":"start"}`，取得綁定玩家的 `round_id`、賽道和道具種子。同一身分只保留最新單人局，最長 24 小時，後端重啟會失效。線上對戰由房間發出共用賽道種子及各自的道具種子。
- 前後端固定每步 10 毫秒。每 1,000 步傳一段操作，結束時傳最後一段。單人使用同一 POST 路徑及 `round_id`、`frame`、`inputs`、`final`，線上使用 `replay` 和 `dead` 訊息。伺服器核對時間、操作順序及出局狀態，拒絕直接提交分數。驗證可確認對局符合遊戲規則，無法辨認操作者是否為真人。

## 6. 監控與故障排查

[backend/main.py](backend/main.py) 從 Linux 的 `/sys` 與 `/proc` 讀取溫度和記憶體。`/api/health` 的 `active_ws_clients` 統計體感測試連線，`rooms_open` 與 `room_players` 才是遊戲房間及玩家數。降頻狀態需另用 `vcgencmd get_throttled` 查詢。首頁載入時間、WebSocket 往返時間及操作延遲是不同指標。

| 觀察 | 下一步 |
| --- | --- |
| 只有公開入口慢 | 比對私人 443、Pi 本機 8081 與不同外網的 8443。檢查公開代理及 Funnel 狀態。 |
| 兩個入口都失敗，SSH 仍能連線 | 在 Pi 查看 `docker ps`、`curl -fsS http://127.0.0.1:8000/api/health`、`curl -fsS http://127.0.0.1:8081/ -o /dev/null`。 |
| 區網和 Tailscale 同時失聯 | 檢查熱點、Wi-Fi 和閘道。能登入時先保存當次開機日誌，避免重啟後遺失線索。 |

Pi 已關閉 Wi-Fi 省電並啟用 `arcade-wifi.service`。服務須先成功連到指定設定檔的閘道，待相同設定檔與閘道的 ping、ARP 持續失敗至少 90 秒，才嘗試重新啟用連線。兩次至少間隔 10 分鐘。完全脫離熱點或只有外網變慢時不會觸發。

```bash
systemctl is-active arcade-wifi.service
journalctl -b -u arcade-wifi.service -u NetworkManager -u tailscaled
journalctl -k -b
```

<a id="team"></a>
## 7. 五人分工

| 角色 | 負責範圍 |
| --- | --- |
| 1 · Linux 與網路 | Pi、Docker、私人 Serve 與公開 Funnel、Nginx、網路恢復、系統監控 |
| 2 · 後端與資料庫 | FastAPI、雙人房間、拳擊判定、恐龍結算、SQLite 與排行榜 API |
| 3 · 共用體感 | 鏡頭切換、校準、七動作測試、拳擊和恐龍的辨識調校 |
| 4 · 拳擊前端 | 第一人稱場景、動畫、角色預覽、畫臉與線上對戰 |
| 5 · 恐龍前端與介面 | 單人與雙人賽道、同步渲染、大廳、排行榜與監控介面 |

## 8. 早期設計參考

團隊規劃時參考了 [NCNU-OpenSource](https://github.com/NCNU-OpenSource) 的歷屆作品。以下保留原始參考連結與本組當時關注的方向。

| 參考專案 | 本組關注的設計問題 |
| --- | --- |
| [real-time-fight](https://github.com/NCNU-OpenSource/real-time-fight) | 如何在第一人稱拳擊中辨識出拳與格擋，讓玩家自繪角色？ |
| [2026-health-exercise](https://github.com/NCNU-OpenSource/2026-health-exercise) | 如何把體感辨識留在瀏覽器，讓 Pi 負責多人同步？ |
| [BobyGamer](https://github.com/NCNU-OpenSource/BobyGamer) | 如何讓玩家直接用瀏覽器跨網段對戰？ |
| [DinoGame.py](https://github.com/NCNU-OpenSource/DinoGame.py) | 如何用相同種子建立雙人恐龍賽道？ |
