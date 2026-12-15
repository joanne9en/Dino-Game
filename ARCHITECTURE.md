# Pi-Motion Arcade — Linux 課程專案架構規劃與交接文件（定案版）

> [!NOTE]
> **團隊規模**：5 人小組
> **核心主題**：以 Raspberry Pi 3 Model B（Debian 13）搭配 Tailscale 打造的「跨網段 3D 體感對戰街機平台」，包含 **Wii 風格 3D 第一人稱拳擊（含自訂手繪臉部貼圖）** 與 **3D 第三人稱多人恐龍大逃殺** 兩款遊戲。

---

## 1. 器材與硬體條件定案（1A / 2A / 3A — 零額外採購）

| 決定項目 | 定案內容 | 說明 |
| :--- | :--- | :--- |
| **鏡頭（1A）** | **玩家筆電內建鏡頭或外接 USB 鏡頭**（已實測外接 `HD Web Camera`，支援最高 1080p @ 30fps） | 鏡頭皆插在筆電端由瀏覽器直接切換取用，樹莓派不接任何鏡頭 |
| **額外硬體（2A）** | **不接任何 GPIO 電子零件** | 純軟體 + Linux 系統管理 + Tailscale 零信任網路架構 |
| **顯示方式（3A）** | **玩家各自使用筆電螢幕** | 樹莓派不接外接螢幕，純當 Headless Linux 伺服器 |
| **現有核心設備** | Raspberry Pi 3 Model B、電源、16G SD 卡、組員筆電、外接 USB 鏡頭（`HD Web Camera`）、Wi-Fi/熱點 | 額外硬體花費 **\$0** |

---

## 2. 樹莓派實機現況與待解問題（2026-12-10 實測）

| 項目 | 實測數值 / 狀態 |
| :--- | :--- |
| **硬體 / OS** | Raspberry Pi 3 Model B Rev 1.2 / Debian GNU/Linux 13 (trixie) `aarch64` / Kernel `6.18.60+rpt-rpi-v8` |
| **資源健康度** | RAM `904Mi`（可用 `699Mi`）、Swap `903Mi`（0B used）、SD 卡剩 `11G`、溫度 `42.4°C`、供電 `throttled=0x0` |
| **Tailscale** | `<pi-tailscale-ip>` / `<your-pi-hostname>.ts.net`（已設好免密碼 SSH Key 登入；雙邊同連相同 Wi-Fi 時走區網直連，延遲 **8ms**） |
| **Wi-Fi 連線** | `wlan0` 2.4GHz（`-51 dBm`，已寫入 `/etc/NetworkManager/conf.d/wifi-powersave-off.conf`，重開機實測 **`Power save: off`**） |

> [!TIP]
> **網路穩定度排查完成（可作為期末報告亮點）**：已透過 `dmesg` / `iw` / `tailscale netcheck` 確認原斷線主因為 Pi 3B Wi-Fi 省電模式與跨校網對稱式 NAT（`MappingVariesByDestIP: true`）。關閉省電並同連相同 Wi-Fi 後已達 **8ms 穩定區網直連**。

---

## 3. 近三年 `NCNU-OpenSource` 相關作品盤點與差異化定位

檢視 [NCNU-OpenSource](https://github.com/NCNU-OpenSource) 近三年（2023–2026）相關 Repo 後，我們的差異化直接針對歷屆學長姐的限制與遺憾進行突破：

| 歷屆學長姐專案（時間） | 他們做了什麼 | 他們的極限 / 遺憾 | 本組的突破與差異化 |
| :--- | :--- | :--- | :--- |
| **[real-time-fight](https://github.com/NCNU-OpenSource/real-time-fight)** *(2025-12)* | Pi 3B + 2D 對打 + MoveNet + LED 燈條 | README 坦承體感招式做不出來，**最後退化成「用手腕摸螢幕格子」**；2D 畫面；Linux 深度僅有 SSH | 實作真正 **Wii 風格 3D 第一人稱拳擊**（出拳/防禦/左右閃避）＋ **獨家「手繪對手臉部 3D 貼圖」** |
| **[2026-health-exercise](https://github.com/NCNU-OpenSource/2026-health-exercise)** *(2025-12)* | 瀏覽器 MediaPipe + 2D Canvas 多人健康操 | 租用 **AWS EC2 雲端主機**，非樹莓派邊緣硬體；2D 平面畫面 | 在 **904MB 老舊 Pi 3B** 上透過算力分離＋Tailscale Zero-Trust＋ARM 監控撐起 **3D 多人即時對戰** |
| **[BobyGamer](https://github.com/NCNU-OpenSource/BobyGamer)** *(2025-01)* | Python MediaPipe + `PyAutoGUI` 模擬鍵盤玩單機網頁遊戲 | 需在本機裝複雜 Python 環境、**只能單人玩**、與 Linux/樹莓派關聯弱 | 免安裝 App，開瀏覽器即可**跨網段多人同場競技**，並深度結合 Linux 維運與網路架構 |
| **[DinoGame.py](https://github.com/NCNU-OpenSource/DinoGame.py)** *(2024-01)* | Pi 3 + Pygame 2D 單機恐龍 + 實體按鍵 | 原本想做 3D（Ursina）但在 Pi 上安裝失敗，**被迫退回 2D 單機按鍵** | 透過瀏覽器 Three.js 實現 **3D 背後視角「雙人恐龍大逃殺」**（同 Seed 賽道並排奔跑） |

---

## 4. 系統總架構（算力分離 + Tailscale Zero-Trust）

```mermaid
flowchart LR
    subgraph P1["玩家 1（筆電瀏覽器 + 內建 / 外接 USB 鏡頭）"]
        CAM1["getUserMedia 鏡頭切換"] --> MP1["MediaPipe.js (30 FPS + 3秒校準)"]
        MP1 --> THREE1["Three.js 3D 引擎 (Wii 拳擊 / 3D 恐龍)"]
        DRAW1["開局手繪臉部 Canvas"] --> THREE1
    end

    subgraph P2["玩家 2（異地筆電瀏覽器 + 內建 / 外接 USB 鏡頭）"]
        CAM2["getUserMedia 鏡頭切換"] --> MP2["MediaPipe.js (30 FPS + 3秒校準)"]
        MP2 --> THREE2["Three.js 3D 引擎 (同步畫面)"]
    end

    subgraph TS["Tailscale Mesh VPN (Zero-Trust)"]
        HTTPS["tailscale serve (自動 HTTPS/WSS + ACL 權限隔離)"]
    end

    subgraph PI["Raspberry Pi 3B (Debian 13 — Docker Compose)"]
        NGINX["Nginx 容器 (nginx:alpine / 靜態檔 + Gzip + 反向代理 + Rate Limit)"]
        API["FastAPI 容器 (python:3.13-slim / WebSocket + API / restart: always)"]
        DB["SQLite Volume (排行榜 / 勝場紀錄)"]
        MON["Linux 邊緣監控 (/api/health: 溫度 / RAM / 延遲)"]
    end

    THREE1 <-->|"WSS 輕量動作 JSON & 臉部貼圖"| HTTPS
    THREE2 <-->|"WSS 輕量動作 JSON & 臉部貼圖"| HTTPS
    HTTPS <-->|"反向代理至本機 Nginx"| NGINX
    NGINX <-->|"Docker 內網 /api & /ws 轉發"| API
    API <--> DB
    API --> MON
```

---

## 5. 兩款 3D 遊戲定案規格（務實可落地版）

### 遊戲 A：Wii 風格 3D 第一人稱體感拳擊（主打款）
* **視角與美術**：Three.js 幾何低多邊形（Low-Poly / Mii 風格：球體頭＋兩顆漂浮拳套＋簡約身體，零 Blender 建模負擔）。第一人稱視角可看到對手正面與自己下方的兩隻拳套。
* **獨家創意 — 自訂手繪臉部 3D 貼圖**：
  * 進房前提供 HTML5 Canvas 小畫板（選色、筆刷、橡皮擦），畫完轉成 5–15 KB PNG DataURL 經 WebSocket 傳給對手，透過 Three.js `TextureLoader` 直接貼在對手的 3D 球形頭上。
* **4 個高區分度核心動作（不硬拆勾拳/上勾拳，避免 2D 鏡頭誤判）**：
  1. **左拳（`PUNCH_L`）/ 右拳（`PUNCH_R`）**：直拳依手腕前伸深度、速度與肘角判定。橫揮則偵測單手從同側快速向胸前移動的軌跡，以雙肩中心為基準扣除身體平移。兩種動作共用同一手的出拳事件，收手後才能再次觸發。
  2. **護頭格擋（`GUARD`）**：拳擊模式以鼻子和肩寬定位雙手。雙拳在下巴兩旁時待機，雙拳抬到額頭兩側、前臂護住臉部時格擋（傷害減免 70%）。
  3. **左右閃避（`LEAN_L` / `LEAN_R`）**：依雙肩中心點的水平偏移判定。明顯側閃可立即觸發。偏移幅度剛過門檻或正在出拳時，需短暫維持側傾，減少身體晃動造成的誤判。已觸發的閃避可與出拳並存。
* **同步機制**：只同步離散狀態事件與血量/體力條（樹莓派權威計算防作弊），3D 出拳與受擊動畫由雙方瀏覽器本地補間播放。

### 遊戲 B：3D 第三人稱背後視角 — 雙人恐龍大逃殺（Dino Battle Royale）
* **視角與美術**：Three.js 第三人稱背後視角，方塊像素風（Voxel）恐龍與沙漠賽道，遠方障礙物提前 1.5–2 秒從地平線出現，大幅改善反應時間。
* **雙人同步大逃殺**：樹莓派開局派發統一隨機種子（Seed），讓 2 位玩家並排跑在完全相同的賽道上，即時看到對手恐龍（誰撞到仙人掌/翼龍就出局飛走，存活者吃雞）。
* **核心動作與「零延遲手感」設計**：
  * 鎖定 **純「跳躍（`JUMP`）＋蹲下（`DUCK`）」**（最穩不誤判；亦提供「雙手上舉」作為免跳輔助模式）。
  * **本地 0 延遲反應**：偵測到肩膀向上瞬時速度（`dy / dt`）瞬間，本地恐龍立刻起跳，不等待樹莓派回傳；同步採用**縮小 20% 的寬容碰撞箱**與**起跳緩衝（Input Buffering）**，徹底解決體感「明明跳了卻撞牆」的痛點。

---

## 6. Linux 課程高分必備亮點（取代 GPIO 的系統深度）

1. **Zero-Trust 零開埠網路架構**：在無實體線、無公網 IP、受限防火牆環境下，利用 `tailscale serve` 一鍵配發合法 HTTPS 憑證（滿足瀏覽器開鏡頭強制 HTTPS 限制），並撰寫 **Tailscale ACLs** 隔離玩家（僅 443）與管理員（22 SSH + 監控後台）。
2. **輕量 Docker Compose 多容器編排（Nginx + FastAPI）與故障自癒**：
   * **`nginx:alpine` 容器（約 5–10 MB RAM）**：作為統一入口，負責前端靜態檔動靜分離與 Gzip 壓縮、`/api` 與 `/ws`（WebSocket Upgrade）反向代理、Rate Limiting 限流與上傳大小限制，以及集中存取日誌。
   * **`python:3.13-slim` FastAPI 容器**：不對主機直接開 Port（僅透過 Docker 內網與 Nginx 溝通），設定 `restart: always`、`mem_limit: 256m`（針對 904MB Pi 3B 做硬性記憶體隔離）、SQLite 資料持久化 Volume，以及唯讀掛載 `/sys/class/thermal` 供 ARM 溫度監控。
   * **現場自癒 Demo**：執行 `docker kill` 殺掉 FastAPI 容器時，Nginx 入口仍維持在線，FastAPI 自動重啟並搭配前端 WebSocket 自動重連；同時確保 5 位組員開發環境完全一致。
3. **ARM 邊緣裝置即時監控後台**：由後端直接讀取 `/proc`、`vcgencmd` 與連線表，在網頁即時呈現 Pi 3B 溫度、降頻狀態（`throttled`）、RAM 使用率、線上人數與每位玩家延遲（Direct vs. DERP Relay），搭配壓測腳本證明 1GB Pi 3B 的承載力。
4. **真實系統除錯紀錄**：將本次實機排查 Pi 3B Wi-Fi 省電休眠與行動熱點斷線的 `dmesg` / `journalctl` / `iw` / `tailscale netcheck` 過程完整寫進報告。

---

## 7. WebSocket 通訊協定與目錄結構草案

### 通訊介面
* 拳擊：`wss://<your-pi-hostname>.ts.net/ws/boxing/{room_id}/{player_name}`
  * 傳送事件：`face_texture`（手繪 PNG DataURL）、`action`（`PUNCH_L` / `PUNCH_R` / `GUARD` / `LEAN_L` / `LEAN_R` / `IDLE`）
  * 接收狀態：`state`（雙方 HP、體力、當前動作、勝者）
* 恐龍：`wss://<your-pi-hostname>.ts.net/ws/dino/{room_id}/{player_name}`
  * 開局接收：`start`（含統一 `seed` 與玩家清單）
  * 傳送事件：`action`（`JUMP` / `DUCK` / `DEAD` + 當前距離分數）

### 建議目錄結構
```text
pi-motion-arcade/
├── backend/
│   ├── main.py              # FastAPI 入口、WebSocket 路由、靜態檔託管
│   ├── rooms.py             # 拳擊房間（血量/防禦/臉部貼圖）& 恐龍房間（Seed/存活狀態）
│   ├── database.py          # SQLite 排行榜與戰績 CRUD
│   ├── sys_monitor.py       # Pi 溫度、throttled、RAM、連線統計 API
│   └── requirements.txt     # fastapi, uvicorn[standard]
├── frontend/
│   ├── index.html           # 大廳入口 + 排行榜 + Pi 3B 即時系統監控列
│   ├── boxing.html          # Wii 風格 3D 拳擊（含開局手繪畫板）
│   ├── dino.html            # 3D 背後視角多人恐龍大逃殺
│   └── js/
│       ├── pose_tracker.js  # 共用 MediaPipe.js + 3秒校準 + 速度判定 + 感應燈號
│       ├── boxing_3d.js     # Three.js 拳擊場景、臉部貼圖與動畫
│       └── dino_3d.js       # Three.js 恐龍賽道、寬容碰撞箱與多人同步
├── Dockerfile               # 輕量 python:3.13-slim 後端映像檔
├── docker-compose.yml       # 多容器編排（nginx:alpine + FastAPI / restart: always / mem_limit / SQLite volume）
├── deploy/
│   ├── nginx.conf           # Nginx 動靜分離、Gzip、WebSocket 反向代理與限流設定
│   └── stress_test.py       # WebSocket 模擬多人壓測腳本
└── README.md                # 完整文件（對標 NCNU-OpenSource 格式）
```

---

## 8. 5 人小組分工表

| 角色 | 負責範圍 |
| :--- | :--- |
| **成員 1（Linux 系統 & 網路組）** | Pi 3B 網路穩定化排錯、`tailscale serve` HTTPS + ACL、Docker Compose 多容器編排（`nginx:alpine` 動靜分離/反向代理/限流 + FastAPI 自癒 Demo）、系統監控 API、壓測腳本與除錯報告 |
| **成員 2（後端 & 資料庫組）** | FastAPI + WebSocket 雙遊戲房間引擎（血量/防禦判定、Seed 同步、臉部貼圖轉發）、SQLite 排行榜 API |
| **成員 3（共用 AI 體感組）** | `pose_tracker.js`（前端下拉選單切換內建／外接 USB 鏡頭、MediaPipe Pose、3 秒基準校準、拳擊 4 動作 Z 軸與速度判定、恐龍瞬時起跳速度、感應除錯條） |
| **成員 4（Wii 3D 拳擊前端組）** | Three.js 第一人稱拳擊場景、幾何 Mii 對手與雙拳動畫、開局手繪臉部小畫板與 3D 貼圖套用 |
| **成員 5（3D 恐龍前端 & UI 組）** | Three.js 第三人稱恐龍大逃殺賽道與多人同步渲染、大廳選單、排行榜與樹莓派即時監控 UI |

---

## 9. 動工前必做：30 分鐘雙重 PoC 驗證（確保 100% 做得出來）

在 5 人全面開寫遊戲前，先完成以下兩項最小驗證：
* [x] **前置**：已完成關閉 Pi 3B Wi-Fi 省電模式（`Power save: off`）並驗證 8ms 區網直連穩定。
* [x] **後端部署與算力分離驗證**：已在樹莓派部署 FastAPI + Uvicorn + WebSockets（`127.0.0.1:8000`），實測高頻 WebSocket 事件下溫度 `47.2°C`、RAM `225 / 905 MB`，系統負載極低。
* [ ] **驗證 A（Tailscale HTTPS 正式網址）**：`tailscale serve --bg 8000` 待 Tailnet 管理員帳號於 Tailscale 後台（`/admin/dns`）啟用 **HTTPS Certificates** 後即可打通 `https://<your-pi-hostname>.ts.net`。
* [x] **驗證 B（體感 7 動作）已完成**。使用 MediaPipe `PoseLandmarker Full`，透過本機 SSH 通道（`http://localhost:8000`）完成鏡頭切換與七種動作真人實測。v7 已加入跳躍落地重設、出拳收手重設與防晃動判定。直拳辨識留待拳擊遊戲實測時再微調。
