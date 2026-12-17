# Bee Kids 協作網站
純靜態網站（HTML / CSS / JS），不需要建置，可直接用 GitHub Pages 發佈。

## 結構
- `assets`：全站可通用的設定、工具和樣式
    -  `site.css`：掌管全站樣式
    -  `site.js`：選單、麵包屑、本頁目錄、頁尾
    -  `link.js`：全站連結管理
    -  `status.js`：載入中提示
-  分頁：每個頁面的 HTML 與頁面專用 JS 放在同一資料夾
    -  `index.html`：最外層首頁
    -  `login`：登入頁
    -  `account`：帳號頁
    -  `ADM`：管理頁
    -  `volunteers`：義工分頁
    -  `children`：兒童分頁
    -  `projects`：活動分頁
