# factory-template

Một "software factory" chạy hoàn toàn trên máy Mac của bạn. Ý tưởng lấy từ
[addyosmani/factory](https://github.com/addyosmani/factory), còn luồng làm việc được gắn
vào [superpowers](https://github.com/obra/superpowers) mà bạn đang dùng.

Ý tưởng cốt lõi chỉ có một: **việc cần phán đoán thì bạn làm, việc thực thi thì máy làm.**
Brainstorm, duyệt spec, duyệt plan và quyết định merge vẫn là của bạn. Phần ở giữa (lấy
issue, implement, kiểm tra, verify, mở draft PR) chạy tự động bằng một lệnh. Factory không
có server, không chạy trên cloud, không có orchestrator riêng. Hàng đợi là GitHub Issues và
labels, nơi làm việc là `git worktree`, còn agent là `claude -p`.

Mặc định **không file nào của factory nằm trong repo dự án**.

> **Bắt đầu nhanh:** muốn thêm factory vào một repo đang có mà không commit gì, làm theo
> [mục 6](#6-thêm-factory-vào-một-repo-có-sẵn-giữ-ở-local). Muốn hiểu cái gì nằm ở đâu, đọc
> [mục 5](#5-giữ-mọi-thứ-ở-local).

---

## Mục lục

1. [Toàn cảnh luồng](#1-toàn-cảnh-luồng)
2. [Vòng đời của một issue (labels)](#2-vòng-đời-của-một-issue-labels)
3. [Bên trong `factory-run`, từng bước](#3-bên-trong-factory-run-từng-bước)
4. [Vòng implement → kiểm tra → verify](#4-vòng-implement--kiểm-tra--verify)
5. [Giữ mọi thứ ở local](#5-giữ-mọi-thứ-ở-local)
6. [Thêm vào repo có sẵn, giữ ở local](#6-thêm-factory-vào-một-repo-có-sẵn-giữ-ở-local)
7. [Dùng hằng ngày](#7-dùng-hằng-ngày)
8. [Cấu hình](#8-cấu-hình)
9. [Khi issue bị trả về](#9-khi-issue-bị-trả-về)
10. [Giới hạn và an toàn](#10-giới-hạn-và-an-toàn)

---

## 1. Toàn cảnh luồng

```mermaid
flowchart TB
    subgraph YOU1["Bạn, tương tác trong Claude Code"]
        BR["superpowers:brainstorming<br/>ra design"] --> PL["superpowers:writing-plans<br/>ra plan, chọn cách thực thi"]
        PL --> FI["/factory-issue<br/>soạn title + done_when, bạn duyệt"]
    end

    subgraph GH["GitHub"]
        ISS["Issue<br/>spec + plan + hash<br/>label: ready-to-implement"]
        PR["Draft PR<br/>bằng chứng: gates, prove-test, verifier"]
    end

    subgraph MAC["Máy của bạn, factory-run, tự động"]
        PICK["Kiểm tra issue<br/>tác giả, hash, hàng đợi review"] --> WT["Worktree mới<br/>cài deps + baseline gates"]
        WT --> IMP["Implementer<br/>claude -p + superpowers"]
        IMP --> CHK["Kiểm tra tất định<br/>scope, test, gates, prove-test"]
        CHK -->|"sửa được"| IMP
        CHK -->|"đạt"| VER["Verifier phiên mới<br/>chỉ đọc, không biết lời kể của tác giả"]
        VER -->|"rejected"| IMP
    end

    subgraph YOU2["Bạn, quyết định"]
        REV{"Review PR"}
    end

    FI -->|"factory-issue"| ISS
    ISS -->|"factory-run"| PICK
    VER -->|"accepted"| PR
    CHK -->|"lỗi nghiêm trọng<br/>hoặc hết vòng"| BACK["Issue: needs-info<br/>+ comment lý do"]
    PR --> REV
    REV -->|"merge"| SHIP["Ship"]
    REV -->|"yêu cầu sửa / đóng"| BACK
```

**Đọc sơ đồ này thế nào.** Bốn khung tương ứng với bốn "nơi" mà công việc đi qua.

**Khung 1 — Bạn, tương tác.** Đây vẫn là luồng hiện tại của bạn, gần như không đổi. Bạn
brainstorm cho tới khi có design được duyệt, viết plan và chọn cách thực thi
(`subagent-driven` hoặc `native`). Điểm mới duy nhất là lệnh `/factory-issue` ở cuối. Lệnh
này không implement gì. Nó soạn hai thứ để bạn duyệt: tiêu đề, và một dòng `done_when` mà
máy hoặc người đọc kiểm tra được. Sau đó nó đóng gói spec và plan thành một issue.

**Khung 2 — GitHub.** Issue chứa nguyên văn spec và plan, kèm một mã SHA-256 tính trên đúng
nội dung đó. Label `factory:ready-to-implement` nghĩa là "được phép build". GitHub đóng
vai trò hàng đợi và là nơi lưu trạng thái. Không có file trạng thái nào khác phải đồng bộ.

**Khung 3 — Máy của bạn, tự động.** Bạn gõ `factory-run`. Runner kiểm tra issue có hợp lệ
không, tạo một worktree sạch từ nhánh chính, và gọi Claude Code ở chế độ headless để
implement theo plan. Kết quả **không được tin dựa trên lời agent nói**. Runner tự chạy các
kiểm tra tất định (bước 3 và 4 bên dưới), rồi gọi một phiên Claude **khác hẳn** để verify.
Lỗi sửa được thì quay lại implementer. Lỗi không nên tự xử lý (chạm vùng cấm, diff quá to,
agent tự báo bị chặn) thì dừng và trả issue về cho bạn.

**Khung 4 — Bạn, quyết định.** Kết quả là một **draft PR**, không bao giờ là một bản merge.
PR có bằng chứng do runner tự tạo ra, nên bạn đọc bằng chứng thay vì đọc lời tự khen của
agent.

---

## 2. Vòng đời của một issue (labels)

```mermaid
stateDiagram-v2
    direction LR
    state "Chưa vào hàng đợi" as NONE
    state "factory:ready-to-implement" as READY
    state "factory:in-progress" as PROGRESS
    state "factory:awaiting-review" as REVIEW
    state "factory:needs-info" as INFO
    state "Đóng" as CLOSED

    [*] --> READY: factory-issue
    [*] --> NONE: factory-issue --hold
    NONE --> READY: bạn gắn label
    READY --> PROGRESS: factory-run claim xong
    READY --> INFO: issue hỏng hoặc hash sai
    PROGRESS --> REVIEW: draft PR đã mở
    PROGRESS --> INFO: lỗi nghiêm trọng, blocked, hết vòng
    INFO --> READY: factory-release --to ready
    REVIEW --> CLOSED: bạn merge PR (Closes N)
    REVIEW --> INFO: bạn đóng PR, cần làm lại
    CLOSED --> [*]
```

**Mỗi issue có đúng một label trạng thái tại một thời điểm.** Label là "máy trạng thái" của
factory. Ai, ở máy nào, cũng nhìn label là biết issue đang ở đâu.

| Label | Nghĩa | Ai chuyển nó |
|---|---|---|
| `factory:ready-to-implement` | Spec và plan đã duyệt, được phép build | `factory-issue`, hoặc bạn |
| `factory:in-progress` | Một lần chạy đang giữ issue này | `factory-run`, sau khi claim |
| `factory:awaiting-review` | Draft PR đã mở, tới lượt bạn | `factory-run`, khi thành công |
| `factory:needs-info` | Đã trả về cho bạn, kèm comment lý do | `factory-run`, khi dừng |
| `factory:verified` (trên PR) | PR đã qua kiểm tra tất định và verifier | `factory-run` |

Có ba chi tiết đáng chú ý:

- **`awaiting-review` là van áp lực.** Nếu đã có `MAX_REVIEW` issue (mặc định 3) ở trạng
  thái này, `factory-run` từ chối chạy. Giới hạn thật của factory không phải số agent chạy
  được, mà là số quyết định đang chờ bạn. Hàng đợi đầy mà vẫn sản xuất thêm thì không phải
  là tiến bộ.
- **Issue tự đóng khi bạn merge**, vì body của PR có `Closes #N`.
- **Đóng PR mà không merge thì issue vẫn nằm ở `awaiting-review`.** `factory-status` sẽ cho
  bạn thấy issue đó. Hãy release hoặc đóng nó.

---

## 3. Bên trong `factory-run`, từng bước

```mermaid
sequenceDiagram
    autonumber
    actor U as Bạn
    participant R as factory-run
    participant GH as GitHub
    participant G as git + origin
    participant I as Implementer (claude -p)
    participant V as Verifier (claude -p)

    U->>R: factory-run [N]
    R->>GH: đếm issue awaiting-review
    alt hàng đợi đầy
        R-->>U: dừng (exit 3)
    end
    R->>GH: đọc issue N (body, tác giả, người sửa cuối)
    R->>R: kiểm tra handoff, hash spec + plan, các trường
    R->>G: fetch base, tạo worktree .worktrees/fq-N
    R->>R: cài deps, baseline gates trên base
    alt base đỏ hoặc setup để lại file rác
        R->>G: xoá worktree + nhánh local
        R-->>U: dừng (exit 5), chưa đụng tới GitHub
    end
    opt REMOTE_CLAIM=true
        R->>G: push nhánh factory/fq-N, không force
    end
    R->>GH: label ready -> in-progress
    loop tối đa MAX_ROUNDS vòng
        R->>I: prompt (vòng 1) hoặc phản hồi (vòng sau, resume session)
        I->>G: commit trong worktree (không push được)
        R->>R: kiểm tra tất định
        R->>V: phiên mới, chỉ đọc, không có lời kể của implementer
        V-->>R: FACTORY_VERIFY accepted hoặc rejected
    end
    R->>G: push factory/fq-N
    R->>GH: tạo draft PR + label verified
    R->>GH: label in-progress -> awaiting-review
    R-->>U: link PR + thông báo macOS
```

Giải thích từng chặng:

**① – ③ Áp lực ngược.** Đây là việc đầu tiên, trước mọi việc tốn kém khác. Hàng đợi review
đầy thì dừng ngay.

**④ – ⑤ Kiểm tra issue.** Runner đọc issue và từ chối nếu:
- tác giả hoặc người sửa body lần cuối không nằm trong `ALLOWED_AUTHORS` (mặc định chỉ có
  tài khoản `gh` của bạn). Lý do: body issue sẽ thành lệnh cho một agent có shell trên máy
  bạn. Trường hợp này runner không ghi gì lên GitHub.
- thiếu khối handoff, spec hoặc plan; hoặc **hash không khớp**, tức spec hay plan đã bị sửa
  sau khi bạn duyệt. Issue chuyển sang `needs-info` kèm lý do.

**⑥ – ⑦ Worktree và baseline.** Runner tạo `.worktrees/fq-N` từ `origin/<base>`, cài
dependency bằng lệnh hợp với lockfile (`npm ci`, `pnpm install --frozen-lockfile`...), rồi
chạy gates **trên chính nhánh base, trước khi có bất kỳ thay đổi nào**. Base đang đỏ thì mọi
verdict sau đó đều vô nghĩa, nên runner dừng. Nếu bước cài đặt sinh file mới (ví dụ một
lockfile chưa được commit), runner cũng dừng, để agent không bị đổ lỗi oan. Cả hai trường
hợp đều chưa đụng tới GitHub.

**⑧ – ⑨ Claim.** Nhánh local tạo bởi `git worktree add -b` đã là một khoá, đủ khi bạn chỉ
dùng một máy. Với `REMOTE_CLAIM=true`, runner còn push một commit rỗng lên
`factory/fq-N` mà không dùng force. Hai máy cùng chạy thì máy push sau bị git từ chối
(non-fast-forward) và tự dừng. Label chỉ để hiển thị trạng thái, không dùng làm khoá vì
label không có compare-and-swap.

**⑩ – ⑭ Vòng làm việc.** Xem mục 4.

**⑮ – ⑱ Bàn giao.** Runner push nhánh, mở **draft** PR (không bao giờ là PR thường, không
bao giờ merge), gắn `factory:verified` cho PR, và chuyển issue sang `awaiting-review`.
Worktree bị xoá để giải phóng ổ đĩa (`REMOVE_WORKTREE_ON_SUCCESS`), còn nhánh thì giữ lại.

Exit code: `0` thành công hoặc không có việc, `3` hàng đợi đầy, `4` đã có lần chạy khác giữ
issue, `5` setup hoặc baseline hỏng, `6` đã trả về cho người.

---

## 4. Vòng implement → kiểm tra → verify

```mermaid
flowchart TD
    START(["Vòng k"]) --> IMP["Implementer<br/>vòng 1: prompt implement<br/>vòng sau: phản hồi, resume session"]
    IMP --> ERR{"Gọi claude lỗi?<br/>đăng nhập, quota, mạng"}
    ERR -->|"có"| PARK
    ERR -->|"không"| BLK{"FACTORY_IMPLEMENT<br/>status=blocked?"}
    BLK -->|"có"| PARK
    BLK -->|"không"| C1{"Worktree sạch<br/>và có commit?"}
    C1 -->|"không"| FIX
    C1 -->|"có"| C2{"Chạm PROTECTED_GLOBS?"}
    C2 -->|"có"| PARK
    C2 -->|"không"| C3{"Diff > MAX_CHANGED_LINES?"}
    C3 -->|"có"| PARK
    C3 -->|"không"| C4{"Sửa test có sẵn?<br/>Thiếu test mới?"}
    C4 -->|"có"| FIX
    C4 -->|"không"| C5{"gates.sh = GREEN?"}
    C5 -->|"MISCONFIGURED"| PARK
    C5 -->|"RED"| FIX
    C5 -->|"GREEN"| C6{"prove-test:<br/>test mới fail khi<br/>bỏ phần implementation?"}
    C6 -->|"không, vẫn pass"| FIX
    C6 -->|"có"| VER["Verifier phiên mới"]
    VER -->|"rejected"| FIX
    VER -->|"accepted"| PR(["Draft PR"])
    FIX["Ghi lại lỗi<br/>làm phản hồi"] --> MORE{"Còn vòng?"}
    MORE -->|"còn"| START
    MORE -->|"hết"| PARK(["Trả về: needs-info<br/>+ comment + giữ worktree"])
```

Sơ đồ chia lỗi thành hai loại, và đó là quyết định thiết kế quan trọng nhất trong vòng này:

- **Sửa được** (ô FIX): agent đã làm sai một điều nó tự sửa được, như quên commit, sửa test
  có sẵn, gates đỏ, test yếu, hay verifier chỉ ra lỗi. Runner gửi lại đúng danh sách lỗi đó,
  resume cùng session để agent nhớ bối cảnh, và chạy thêm một vòng (mặc định tối đa 3 vòng).
- **Nghiêm trọng** (ô PARK): những thứ một lần chạy không người trông không được phép tự lách
  qua. Chạm vùng cấm hay diff quá to nghĩa là spec cần người xem lại hoặc cần chia nhỏ. Gates
  MISCONFIGURED là lỗi cấu hình chứ không phải lỗi của agent. Lỗi gọi Claude (đăng nhập,
  quota) thì agent không tự sửa được. Những trường hợp này dừng ngay.

Ý nghĩa của từng bước kiểm tra:

| Kiểm tra | Tại sao |
|---|---|
| Worktree sạch, có commit | Mọi thứ đánh giá phải nằm trong commit, không nằm ở file rác |
| `PROTECTED_GLOBS` | Auth, migration, CI, cấu hình factory... không bao giờ được sửa tự động |
| `MAX_CHANGED_LINES` | Diff 2.000 dòng thì không ai review nổi. Spec cần được chia nhỏ |
| Không sửa test có sẵn | Agent hay sửa assertion cho khớp với code sai. Test cũ là "hợp đồng" |
| Có test mới | `done_when` phải được chứng minh bằng test |
| `gates.sh` | types, lint, test, build. Dòng `FACTORY_GATES:` là verdict không ai cãi được |
| `prove-test.sh` | Đưa mọi file không phải test về base rồi chạy test mới. Test **phải fail**. Test vẫn pass khi không có code mới tức là nó không test gì cả |
| Verifier | Đọc diff "lạnh", không biết lời kể của tác giả, kiểm tra theo spec, `done_when`, chất lượng test, rủi ro. Không chắc thì reject |

Implementer và verifier là **hai tiến trình `claude` riêng biệt**, không phải hai subagent
trong cùng một phiên. Verifier không nhận được bản tóm tắt của implementer, chỉ nhận dữ
kiện do runner đo được.

---

## 5. Giữ mọi thứ ở local

Mục này trả lời câu hỏi: **dùng factory thì cái gì phải nằm trong repo, cái gì được đẩy
lên GitHub?**

```mermaid
flowchart LR
    subgraph LOCAL["Chỉ trên máy bạn, không bao giờ commit hay push"]
        KIT["~/factory-template/kit<br/>scripts, prompts, settings, local.conf"]
        BIN["~/.local/bin/factory-*<br/>~/.claude/commands/factory*.md<br/>(symlink tới kit)"]
        ST[".git/factory/<br/>local.conf cá nhân<br/>prompts/, settings/ override<br/>docs/ spec+plan riêng<br/>runs/ log"]
        EX[".git/info/exclude<br/>/.worktrees/<br/>/.factory-context/"]
        WTS[".worktrees/fq-N<br/>.factory-context/ spec+plan"]
    end

    subgraph REMOTE["GitHub"]
        I2["Issue + labels<br/>(luôn có: đây là hàng đợi)"]
        B2["Nhánh factory/fq-N<br/>+ draft PR<br/>(luôn có: đây là kết quả)"]
        C2["Commit claim rỗng"]
        D2["Commit spec + plan trong PR"]
    end

    KIT --- BIN
    ST --> WTS
    WTS -->|"code thay đổi"| B2
    WTS -.->|"chỉ khi REMOTE_CLAIM=true"| C2
    WTS -.->|"chỉ khi SPEC_IN_PR=true"| D2
    ST -.->|"spec+plan nằm trong body issue"| I2
```

### Ba chế độ cài đặt

| | `./install.sh` (global, **mặc định**) | `--repo PATH --untracked` | `--repo PATH` |
|---|---|---|---|
| Kit nằm ở | thư mục bạn clone, ví dụ `~/factory-template` | `<repo>/.factory/` | `<repo>/.factory/` |
| File trong repo | **không có** | có, nhưng bị ignore qua `.git/info/exclude` | có, để commit |
| `git status` sau khi cài | sạch | sạch | thấy file mới |
| Lệnh | `factory-run` (qua PATH) | `.factory/bin/factory-run` | `.factory/bin/factory-run` |
| Cập nhật kit | `git pull` một lần cho mọi repo | copy lại | copy lại + commit |
| Hợp với | dùng một mình, nhiều repo | muốn sửa kit riêng cho repo đó | cả team dùng chung |

**Global là lựa chọn khuyên dùng cho bạn.** Kit nằm một chỗ. Các lệnh và slash command là
symlink tới kit. Mọi thứ riêng cho từng repo nằm trong `.git/` của repo đó. `.git/` không
bao giờ được commit hay push, nên bạn không cần thêm luật ignore nào.

Có một điểm đáng biết: runner luôn chạy scripts, prompts và hook từ **kit trên máy bạn**,
không chạy từ worktree. Vì vậy factory hoạt động ngay cả khi nhánh chính của repo không hề
biết đến nó. Đây cũng là một lớp an toàn: agent làm việc trong worktree không thể sửa luật
đang áp lên chính nó.

### Hai tuỳ chọn quyết định cái gì lên GitHub

Đặt trong `.git/factory/local.conf` (riêng một repo) hoặc trong `kit/local.conf` (mọi repo):

| Tuỳ chọn | `true` (mặc định) | `false` |
|---|---|---|
| `SPEC_IN_PR` | spec và plan được commit vào PR, reviewer thấy ngay trong diff | spec và plan **không vào git**. Runner ghi chúng vào `.factory-context/` trong worktree (đã ignore, agent chỉ được đọc). Chúng chỉ còn nằm trong body issue |
| `REMOTE_CLAIM` | push một commit claim rỗng trước, chặn việc hai máy build cùng một issue | chỉ khoá bằng nhánh local. **Không có gì được push cho tới khi mở draft PR** |

Với `SPEC_IN_PR=false` và `REMOTE_CLAIM=false`, thứ duy nhất rời khỏi máy là **issue** (bạn
tự tạo) và **nhánh chứa đúng phần code thay đổi + draft PR**.

### Giữ cả spec và plan của superpowers ở local

Mặc định superpowers lưu và commit design vào `docs/superpowers/specs/`, plan vào
`docs/superpowers/plans/`. Nếu không muốn chúng vào lịch sử repo, hãy dặn Claude ngay khi
brainstorm, vì superpowers ưu tiên chỉ dẫn của bạn hơn vị trí mặc định:

> Lưu design vào `.git/factory/docs/specs/` và plan vào `.git/factory/docs/plans/`, không commit.

`factory-init` đã tạo sẵn hai thư mục này. `/factory-issue` tự tìm trong đó, và
`factory-issue` chấp nhận file nằm ngoài working tree.

### Tuỳ biến cho từng repo mà không commit gì

Đặt một file cùng tên vào `.git/factory/` để thay bản trong kit cho riêng repo đó:

```
.git/factory/local.conf               # cấu hình
.git/factory/prompts/implement.md     # thêm quy ước riêng của repo cho implementer
.git/factory/prompts/verify.md        # tiêu chí review riêng
.git/factory/settings/implementer.json  # nới allowlist, ví dụ thêm Bash(make:*)
```

### Thứ tự nạp cấu hình

```mermaid
flowchart LR
    A["Mặc định<br/>trong code"] --> B["kit/local.conf<br/>mọi repo"]
    B --> C["repo/.factory/local.conf<br/>nếu team commit"]
    C --> D[".git/factory/local.conf<br/>cá nhân, repo này"]
    D --> E["Biến môi trường<br/>FACTORY_CLAUDE_BIN"]
    E --> F(["Giá trị cuối"])
```

Tầng sau ghi đè tầng trước. Dòng đầu log của mỗi lần chạy in ra những file đã được nạp.

---

## 6. Thêm factory vào một repo có sẵn, giữ ở local

Mục này là hướng dẫn liền mạch cho trường hợp phổ biến nhất: bạn đã có một repo đang
phát triển, muốn dùng factory cho repo đó, nhưng **không commit file nào của factory** vào
repo. Làm theo thứ tự. Mỗi bước đều có lệnh để tự kiểm tra kết quả.

```mermaid
flowchart LR
    A["6.1 Cài kit<br/>một lần trên máy"] --> B["6.2 factory-init<br/>trong repo"]
    B --> C["6.3 Gates<br/>ra GREEN"]
    C --> D["6.4 Chọn mức<br/>giữ local"]
    D --> E["6.5 Bảo vệ<br/>nhánh chính"]
    E --> F["6.6 Chạy thử<br/>với issue nhỏ"]
```

### 6.1 Cài kit một lần trên máy

Cần có `git`, `gh` (đã `gh auth login`), `jq`, `node`, Claude Code CLI đã đăng nhập, và
plugin superpowers được bật ở **user scope**, để các phiên `claude -p` cũng dùng được.

```bash
brew install gh jq
git clone https://github.com/tuanquanghpvn/factory-template.git ~/factory-template
cd ~/factory-template
./install.sh --dry-run        # xem trước sẽ tạo những symlink nào
./install.sh                  # symlink vào ~/.local/bin và ~/.claude/commands
```

Kiểm tra:

```bash
command -v factory-run        # phải ra ~/.local/bin/factory-run
ls -l ~/.claude/commands/factory*.md
```

Nếu `command -v` không ra gì, thêm dòng installer in ra (`export PATH="$HOME/.local/bin:$PATH"`)
vào `~/.zshrc` rồi mở terminal mới. Bước này làm một lần cho mọi repo.

### 6.2 Chuẩn bị repo bằng `factory-init`

```bash
cd /path/to/your-repo
git status                    # nên sạch trước khi bắt đầu, để dễ thấy nếu có gì thay đổi
factory-init --labels
```

Lệnh này chỉ ghi vào bên trong `.git/` và lên GitHub:

| Tạo ra | Ở đâu | Có bị commit không |
|---|---|---|
| Config cá nhân (mọi dòng đều comment sẵn) | `.git/factory/local.conf` | Không, nằm trong `.git/` |
| Thư mục cho spec/plan riêng, prompt override, log | `.git/factory/docs/`, `prompts/`, `settings/`, `runs/` | Không |
| Luật ignore cho `/.worktrees/` và `/.factory-context/` | `.git/info/exclude` | Không. Đây là bản `.gitignore` riêng của máy bạn |
| 6 label `factory:*` | Trên GitHub | Không phải file. Chỉ cần làm một lần cho mỗi repo GitHub |

Kiểm tra:

```bash
git status                    # vẫn phải sạch như trước
cat .git/info/exclude         # có /.worktrees/ và /.factory-context/
```

Factory **không đụng** tới `CLAUDE.md`, `.claude/settings.json`, `.gitignore` hay bất kỳ
file nào đang có. Quyền và hook cho agent chỉ được nạp riêng qua `claude --settings` trong
lúc runner chạy. Slash command nằm ở `~/.claude/commands/`, không nằm trong repo. Nếu repo
đã có một lệnh cùng tên `factory` hoặc `factory-issue` trong `.claude/commands/`, hãy đổi
tên một bên cho khỏi trùng.

### 6.3 Cho gates ra GREEN trên nhánh chính

```bash
git switch main && git pull
~/factory-template/kit/gates.sh full
```

Dòng cuối phải là `FACTORY_GATES: level=full status=GREEN ...`. Gates tự lấy các script
`typecheck`, `lint`, `test`, `build` trong `package.json`. Nếu ra `MISCONFIGURED` (thiếu
một gate bắt buộc) hoặc lệnh của repo khác chuẩn, hãy khai báo trong config cá nhân:

```bash
$EDITOR .git/factory/local.conf
```

```bash
# Ví dụ cho một repo dùng pnpm + vitest + tsc
GATE_CMD_TYPES="pnpm tsc --noEmit"
GATE_CMD_LINT="pnpm eslint ."
GATE_CMD_TEST="pnpm vitest run"
TEST_FILES_CMD="pnpm vitest run"     # bắt buộc đúng: dùng để chứng minh test mới fail khi bỏ code
# Repo chưa có lint thì bỏ lint khỏi danh sách bắt buộc:
# REQUIRED_FAST="types"
# REQUIRED_FULL="types test"
```

Thêm hai điều cần kiểm tra trên repo có sẵn:

- **Lockfile phải được commit.** Mỗi lần chạy, runner tạo một worktree mới rồi cài
  dependency (`npm ci`, `pnpm install --frozen-lockfile`...). Nếu bước này sinh file mới,
  runner dừng để agent không bị đổ lỗi oan. Repo không có lockfile thì đặt `SETUP_CMD`.
- **Output của build phải nằm trong `.gitignore`** (ví dụ `dist/`), vì lý do tương tự.

### 6.4 Chọn mức "giữ ở local"

Ở các bước trên, kit và config đã nằm ngoài repo. Phần còn lại là chọn những gì đi kèm PR.
Thêm vào `.git/factory/local.conf` nếu muốn mức local nhất:

```bash
SPEC_IN_PR=false      # spec + plan không vào git, chỉ nằm trong issue
REMOTE_CLAIM=false    # không push gì cho tới khi mở draft PR
```

Lúc đó, thứ duy nhất lên GitHub là **issue** (do bạn tạo) và **nhánh `factory/fq-N` chứa
đúng phần code thay đổi, kèm draft PR**. Giải thích đầy đủ ở
[mục 5](#5-giữ-mọi-thứ-ở-local).

Nếu muốn spec và plan của superpowers cũng không vào lịch sử repo, hãy dặn Claude khi
brainstorm:

> Lưu design vào `.git/factory/docs/specs/` và plan vào `.git/factory/docs/plans/`, không commit.

### 6.5 Bảo vệ nhánh chính (nên làm)

Trên GitHub: Settings → Rules → Rulesets (hoặc Branches). Bật "require a pull request" và
"block force pushes" cho nhánh chính. Factory không bao giờ merge, nhưng đây là lớp chặn
thật sự, phòng khi có gì đó lọt qua các lớp bảo vệ ở máy.

### 6.6 Chạy thử với một issue nhỏ

Chọn một việc nhỏ, có test rõ ràng, ví dụ "thêm hàm `formatBytes` kèm test". Brainstorm và
viết plan như bình thường, gõ `/factory-issue`, rồi:

```bash
factory-run --dry-run 12      # chỉ kiểm tra issue: tác giả, hash, các trường. Không đổi gì
factory-run 12                # chạy thật
factory-status                # hoặc /factory trong Claude Code
```

Trong lúc chạy, checkout chính của bạn không bị đụng tới. Runner làm trong `.worktrees/fq-12`.
Sau khi xong:

```bash
git status                    # vẫn sạch: worktree bị ignore, log nằm trong .git/factory/runs/
```

Nếu issue bị trả về, xem [mục 9](#9-khi-issue-bị-trả-về).

### Gỡ factory khỏi một repo

```bash
rm -rf .git/factory .worktrees
# Xoá hai dòng /.worktrees/ và /.factory-context/ trong .git/info/exclude (tuỳ chọn)
# Label factory:* trên GitHub để nguyên hoặc xoá tay
```

Gỡ khỏi cả máy: chạy `~/factory-template/install.sh --uninstall` để xoá các symlink.

### Nếu bạn muốn commit factory vào repo (cho cả team)

```bash
~/factory-template/install.sh --repo /path/to/your-repo             # tạo .factory/ để commit
~/factory-template/install.sh --repo /path/to/your-repo --untracked # có file nhưng bị ignore
```

Ở hai chế độ này, lệnh là `.factory/bin/factory-run`... Config chung của team nằm ở
`.factory/local.conf`, và mỗi người vẫn có thể ghi đè trong `.git/factory/local.conf`.

---

## 7. Dùng hằng ngày

**1. Brainstorm và plan, như cũ.** `superpowers:brainstorming` → duyệt design →
`superpowers:writing-plans` → duyệt plan và chọn cách thực thi.

**2. Gõ `/factory-issue` trong cùng phiên.** Claude tìm spec và plan, soạn `title` và
`done_when`, chờ bạn duyệt, rồi chạy:

```bash
factory-issue --spec <spec> --plan <plan> --title "..." \
  --done-when "test/export.test.ts passes and GET /reports.csv returns text/csv" \
  --execution subagent-driven          # thêm --hold để tạo mà chưa xếp hàng
```

**3. Chạy.**

```bash
factory-run              # issue sẵn sàng cũ nhất
factory-run 42           # một issue cụ thể
factory-run --dry-run    # chỉ kiểm tra issue, không đổi gì
```

Máy được giữ thức (`caffeinate`) suốt lần chạy, có thông báo macOS khi xong. Bạn có thể
làm việc khác, vì runner làm trong worktree riêng, không đụng vào checkout chính.

**4. Xem cái gì đang chờ bạn:** `/factory` trong Claude Code, hoặc `factory-status`.

**5. Review draft PR.** PR có `Closes #N`, các dòng `FACTORY_GATES` / `PROVE_TEST` /
`FACTORY_VERIFY` do runner tạo, các finding của verifier, và tóm tắt của implementer (được
đánh dấu rõ là lời của chính tác giả). Bạn merge, yêu cầu sửa, hoặc đóng.

---

## 8. Cấu hình

Những biến quan trọng nhất (danh sách đầy đủ kèm chú thích nằm trong `kit/local.conf`):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `MAX_REVIEW` | 3 | Số PR chờ review tối đa trước khi runner từ chối chạy |
| `MAX_CHANGED_LINES` | 400 | Diff lớn hơn thì trả về, đề nghị chia nhỏ spec |
| `MAX_ROUNDS` | 3 | Số vòng implement → kiểm tra → verify |
| `ALLOWED_AUTHORS` | tài khoản `gh` | Ai được phép viết hoặc sửa issue để factory chạy |
| `PROTECTED_GLOBS` | `.factory/** .claude/** .github/workflows/** **/migrations/** **/*.sql .env*` | Vùng cấm |
| `TEST_FILES_CMD` | `npm test --` | Lệnh chạy vài file test cụ thể (vitest: `npx vitest run`) |
| `REQUIRED_FAST` / `REQUIRED_FULL` | `types lint` / `types lint test` | Gate bắt buộc. Thiếu thì ra MISCONFIGURED |
| `GATE_CMD_*` | rỗng | Ghi đè lệnh gate tự nhận diện từ `package.json` |
| `SPEC_IN_PR` / `REMOTE_CLAIM` | `true` / `true` | Xem [Giữ mọi thứ ở local](#5-giữ-mọi-thứ-ở-local) |
| `IMPLEMENT_MODEL` / `VERIFY_MODEL` | rỗng | Ví dụ dùng model mạnh nhất cho verifier |
| `SUPERPOWERS_SCRIPT_DIRS` | rỗng (tự tìm) | Thư mục chứa script của superpowers, xem bên dưới |

**Quyền cho các skill của superpowers.** `subagent-driven-development` chạy các script
`sdd-workspace`, `task-brief`, `review-package`, `sdd-repo`, còn `executing-plans` chạy
`task-start`, `task-done`, đều bằng đường dẫn tuyệt đối trong thư mục plugin. Trong lần chạy
không người trông, lệnh nào chưa được cho phép thì bị từ chối ngay. Vì vậy, mỗi lần chạy,
runner tìm các thư mục `*/subagent-driven-development/scripts` và `*/executing-plans/scripts`
trong `~/.claude/plugins` và `~/.claude/skills`, rồi cho phép **đúng từng file đó**, chỉ cho
implementer (verifier không được). Runner cũng cho phép xoá workspace nháp
`.superpowers/sdd/` của skill, nhưng chỉ bên trong worktree. Log ghi rõ số script được cho
phép. Nếu không tìm thấy script nào, log có cảnh báo: hãy cài superpowers ở user scope hoặc
đặt `SUPERPOWERS_SCRIPT_DIRS`.

---

## 9. Khi issue bị trả về

Đọc comment trên issue. Log đầy đủ nằm ở `.git/factory/runs/<run-id>/`, gồm prompt, JSON của
từng lần gọi claude, log gates, log prove-test và các phản hồi giữa các vòng. Worktree vẫn
còn ở `.worktrees/fq-N` để bạn mở ra xem.

```bash
factory-release 42             # xoá worktree, nhánh local, nhánh remote (nếu có); về lại ready
factory-release 42 --to info   # hoặc để ở needs-info
```

Nếu log có dòng `denied tool calls`, nghĩa là agent cần một lệnh chưa được cho phép. Hãy
copy `kit/settings/implementer.json` vào `.git/factory/settings/` rồi nới allowlist ở đó.

---

## 10. Giới hạn và an toàn

- **Các lớp bảo vệ, xếp từ mạnh tới yếu:** branch protection trên GitHub → kiểm tra tất định
  sau khi chạy → quyền `dontAsk` với allowlist (agent không có `git push`, `gh`, `curl`) →
  hook `guard.sh`. Hook chỉ là lớp phụ, không phải ranh giới bảo mật.
- Gates tự nhận diện script `typecheck`, `lint`, `test`, `build` trong `package.json`.
  Monorepo thì đặt `GATE_CMD_*`.
- Mỗi vòng tốn một phiên implementer, mỗi lần verify tốn một phiên verifier, đều tính vào
  usage gói Claude của bạn.
- Script được viết theo bash 3.2 (bash mặc định của macOS), nhưng bộ test chạy trên bash 5
  (Linux). Nếu gặp lỗi cú pháp trên Mac, hãy báo lại.

## Cấu trúc thư mục

```
factory-template/
  install.sh                 global (mặc định) | --repo PATH [--untracked] | --uninstall
  kit/
    local.conf               mặc định cho mọi repo
    bin/factory-init         chuẩn bị một repo, không thêm file nào vào working tree
    bin/factory-issue        spec + plan -> issue có hash
    bin/factory-run          runner
    bin/factory-status       control room
    bin/factory-release      gỡ claim
    bin/factory-labels       tạo label
    gates.sh                 verdict tất định cho Node/TS
    prove-test.sh            test mới phải fail khi bỏ phần implementation
    hooks/guard.sh           PreToolUse hook, chỉ bật khi FACTORY_RUN=1
    settings/*.json          quyền của implementer / verifier (nạp qua --settings)
    prompts/*.md             implement, fix, verify, pr-body
    lib/common.sh
  commands/                  /factory-issue, /factory
  tests/run.sh               77 kịch bản end-to-end
```

## Test

```bash
bash tests/run.sh
```

Dùng `gh` và `claude` giả lập, còn git, node, gates và worktree đều là thật. Các kịch bản
gồm: chạy thành công, sửa test cũ, test yếu, verifier từ chối, chạm vùng cấm, diff quá to,
issue bị sửa, người lạ tạo issue, hàng đợi đầy, hai lần chạy giành cùng một issue, base đỏ,
lỗi đăng nhập Claude, cài global không để lại file nào trong repo, cài untracked,
`SPEC_IN_PR=false` + `REMOTE_CLAIM=false`, spec nằm ngoài repo, override prompt theo repo,
allowlist cho script của superpowers, và hook.
