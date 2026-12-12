# factory-template

Một "software factory" chạy hoàn toàn trên máy Mac của bạn. Ý tưởng lấy từ
[addyosmani/factory](https://github.com/addyosmani/factory), còn luồng làm việc được gắn
vào [superpowers](https://github.com/obra/superpowers) mà bạn đang dùng.

Ý tưởng cốt lõi chỉ có một: **việc cần phán đoán thì bạn làm, việc thực thi thì máy làm.**

- **Feature:** bạn brainstorm, duyệt spec, duyệt plan. Máy implement, kiểm tra, verify, rồi
  mở draft PR.
- **Bug:** bạn nói hành vi đúng là gì. Máy tái hiện lỗi, tìm root cause rồi **dừng lại chờ
  bạn duyệt**. Sau khi bạn duyệt, máy mới sửa, kiểm tra, verify và mở draft PR.
- **Merge luôn là việc của bạn.**

Factory không có server, không chạy trên cloud, không có orchestrator riêng. Hàng đợi là
GitHub Issues và labels, nơi làm việc là `git worktree`, còn agent là `claude -p`.

**Mọi thứ nằm ở một chỗ: `.factory/` trong repo của bạn.** Đó là bản clone của repo này,
cộng với thư mục `.factory/local/` chứa toàn bộ dữ liệu trên máy (config, quyền đọc, log,
worktree, tài liệu local). Factory không ghi gì vào `.git/` của repo.

```bash
cd /path/to/your-repo
git clone https://github.com/tuanquanghpvn/factory-template.git .factory
.factory/install.sh
```

Sau đó, trong Claude Code bạn chỉ dùng hai lệnh:

- **`/factory-new`**: đưa việc mới vào hàng đợi (feature sau khi brainstorm + plan, hoặc bug).
- **`/factory-run`**: trao đổi xem chạy gì, cho chạy ở nền, hỏi tiến độ, xem thống kê.

> **Hướng dẫn chi tiết:** [mục 9](#9-thêm-factory-vào-một-repo-có-sẵn).

---

## Mục lục

1. [Toàn cảnh](#1-toàn-cảnh)
2. [Hai lệnh trong Claude Code](#2-hai-lệnh-trong-claude-code)
3. [Vòng đời của một issue (labels)](#3-vòng-đời-của-một-issue-labels)
4. [Luồng feature](#4-luồng-feature)
5. [Luồng bug, điều tra rồi mới sửa](#5-luồng-bug-điều-tra-rồi-mới-sửa)
6. [Vòng làm → kiểm tra → verify](#6-vòng-làm--kiểm-tra--verify)
7. [Quyền đọc MCP và CLI, setup một lần](#7-quyền-đọc-mcp-và-cli-setup-một-lần)
8. [Mọi thứ nằm trong `.factory/`](#8-mọi-thứ-nằm-trong-factory)
9. [Thêm factory vào một repo có sẵn](#9-thêm-factory-vào-một-repo-có-sẵn)
10. [Dùng hằng ngày](#10-dùng-hằng-ngày)
11. [Cấu hình](#11-cấu-hình)
12. [Khi issue bị trả về](#12-khi-issue-bị-trả-về)
13. [Log, lịch sử và cải tiến theo thời gian](#13-log-lịch-sử-và-cải-tiến-theo-thời-gian)
14. [Giới hạn và an toàn](#14-giới-hạn-và-an-toàn)

---

## 1. Toàn cảnh

```mermaid
flowchart TB
    subgraph YOU1["Bạn, tương tác trong Claude Code"]
        BR["superpowers:brainstorming<br/>+ writing-plans"] --> FF["/factory-new<br/>feature: spec + plan đã duyệt"]
        BUGIN["Bug: mô tả, issue gốc,<br/>Sentry, log"] --> FB["/factory-new<br/>bug: bạn xác nhận hành vi đúng"]
    end

    subgraph GH["GitHub"]
        ISS["Issue<br/>nội dung đã duyệt + hash<br/>label: ready-to-implement"]
        RC["Comment root cause<br/>label: fix-review"]
        PR["Draft PR<br/>bằng chứng do runner tạo"]
    end

    subgraph MAC["Máy của bạn, factory-run, tự động"]
        F1["Feature: implement plan"]
        B1["Bug pha 1: điều tra<br/>test hồi quy fail + báo cáo"]
        B2["Bug pha 2: sửa<br/>test hồi quy bị khoá"]
        CHK["Kiểm tra tất định<br/>+ verifier phiên mới"]
    end

    subgraph YOU2["Bạn, quyết định"]
        OK{"Duyệt root cause?"}
        REV{"Review PR"}
    end

    FF --> ISS
    FB --> ISS
    ISS -->|"feature"| F1 --> CHK
    ISS -->|"bug"| B1 --> RC --> OK
    OK -->|"gắn lại ready"| B2 --> CHK
    CHK -->|"đạt"| PR --> REV
    REV -->|"merge"| SHIP["Ship"]
    CHK -->|"lỗi nghiêm trọng<br/>hoặc hết vòng"| BACK["needs-info<br/>+ comment lý do"]
```

**Đọc sơ đồ này thế nào.** Công việc đi qua bốn "nơi". Hai trong số đó là bạn.

**Bạn, tương tác.** Với feature, luồng hiện tại của bạn gần như không đổi: brainstorm, viết
plan, rồi gõ `/factory-new` để đóng gói spec và plan thành issue. Với bug, bạn cũng gõ
`/factory-new`, kèm mô tả hay link. Claude giúp bạn viết báo cáo lỗi và lấy bằng chứng production (đã che dữ
liệu nhạy cảm) trong lúc bạn đang ngồi ở máy. Có một điều chỉ bạn quyết được: **hành vi
đúng là gì**.

**GitHub.** Issue chứa nguyên văn nội dung bạn đã duyệt, kèm một mã SHA-256. Label là trạng
thái. Với bug, GitHub còn là nơi bạn đọc root cause và duyệt nó, kể cả từ điện thoại.

**Máy của bạn, tự động.** `factory-run` lấy issue, làm việc trong một worktree riêng, và
**không tin lời agent**: runner tự chạy các kiểm tra tất định, rồi gọi một phiên Claude
khác hẳn để verify. Bug được chia hai pha, với một điểm dừng chờ bạn ở giữa.

**Bạn, quyết định.** Kết quả cuối luôn là một **draft PR**, không bao giờ là một bản merge.

---

## 2. Hai lệnh trong Claude Code

Bạn chỉ cần nhớ hai lệnh. Mỗi lệnh tự hiểu bạn muốn gì và chọn đúng quy trình.

| Lệnh | Dùng khi | Lệnh tự chọn |
|---|---|---|
| **`/factory-new`** | Có việc mới cho factory: vừa xong `brainstorming` + `writing-plans`, hoặc gặp một bug (mô tả, link issue, Sentry, log) | **feature** hoặc **bug**. Chưa rõ thì hỏi một câu. Mới có ý tưởng thì gợi ý brainstorm trước. Luôn chờ bạn duyệt rồi mới tạo issue |
| **`/factory-run`** | Muốn factory làm việc, hoặc muốn biết nó đang làm gì | Gõ không kèm gì: xem cái gì đang chờ bạn rồi đề xuất chạy gì. Hoặc kèm số issue, `all`, `status`, `stop`, `stats`, `review`, `kit-review`, `setup` |

Ví dụ: `/factory-run 12 14`, `/factory-run all`, `/factory-run status`, `/factory-run review`.
Cũng có thể nói tự nhiên sau khi đã gọi lệnh: "tới đâu rồi?", "dừng sau cái này".

**Theo chuẩn skill của Claude Code.** Mỗi lệnh là một skill: một thư mục có `SKILL.md`
ngắn (mô tả, khi nào dùng, bảng điều hướng) và các file quy trình nằm cùng thư mục, chỉ
được đọc khi cần.

```
skills/factory-new/    SKILL.md, feature.md, bug.md
skills/factory-run/    SKILL.md, run.md, status.md, setup.md, review.md, kit-review.md
```

- `install.sh` copy hai thư mục này vào `~/.claude/skills/`. Đó là nơi duy nhất ngoài
  repo mà installer ghi vào, và repo không có thêm file nào.
- Skill luôn gọi `.factory/bin/…` của repo bạn đang mở, nên một bản cài dùng chung được
  cho mọi repo.
- **Chỉ bạn bắt đầu được `/factory-run`** (`disable-model-invocation`), vì nó tốn usage và
  claim issue. **`/factory-new` thì Claude có thể tự đề nghị**, ví dụ ngay sau
  `writing-plans`.
- Sau `git -C .factory pull`, chạy `.factory/install.sh --skills-only` để cập nhật skill.
  Nếu bạn quên, `factory-status` và runner sẽ nhắc.

Các lệnh terminal bên dưới vẫn dùng được trực tiếp:

| Bạn muốn | Ở terminal, từ gốc repo |
|---|---|
| Chạy issue ở nền, theo dõi, dừng | `.factory/bin/factory-batch` |
| Chạy một issue ngay trong terminal | `.factory/bin/factory-run [N]` |
| Xem cái gì đang chờ bạn | `.factory/bin/factory-status` |
| Tạo issue từ spec + plan, hoặc từ báo cáo lỗi | `.factory/bin/factory-feature`, `.factory/bin/factory-bug` |
| Cấp quyền đọc MCP/CLI cho mọi phiên | `.factory/bin/factory-tools` |
| Lịch sử, kết quả PR, thống kê, hub | `.factory/bin/factory-history` |
| Gỡ claim của một issue để chạy lại | `.factory/bin/factory-release N` |
| Cài đặt, cài lại, cập nhật skill | `.factory/install.sh` (`--skills-only`) |

| Loại | Nhánh | Worktree | Tiêu đề PR |
|---|---|---|---|
| Feature | `factory/feat-N` | `.factory/local/worktrees/feat-N` | `feat: …` |
| Bug | `factory/fix-N` | `.factory/local/worktrees/fix-N` | `fix: …` |

---

## 3. Vòng đời của một issue (labels)

```mermaid
stateDiagram-v2
    direction LR
    state "factory:ready-to-implement" as READY
    state "factory:in-progress" as PROGRESS
    state "factory:fix-review" as FIXREVIEW
    state "factory:awaiting-review" as REVIEW
    state "factory:needs-info" as INFO
    state "Đóng" as CLOSED

    [*] --> READY: factory-feature hoặc factory-bug
    READY --> PROGRESS: factory-run nhận issue
    READY --> INFO: issue hỏng hoặc hash sai
    PROGRESS --> FIXREVIEW: bug, root cause đã đăng
    FIXREVIEW --> READY: bạn duyệt bằng cách gắn lại ready
    PROGRESS --> REVIEW: draft PR đã mở
    PROGRESS --> INFO: lỗi nghiêm trọng, blocked, hết vòng
    INFO --> READY: factory-release --to ready
    REVIEW --> CLOSED: bạn merge PR
    CLOSED --> [*]
```

**Mỗi issue có đúng một label trạng thái tại một thời điểm**, cộng thêm một label loại
(`factory:feature` hoặc `factory:bug`) để lọc.

| Label | Nghĩa | Ai chuyển nó |
|---|---|---|
| `factory:ready-to-implement` | Được phép chạy pha tiếp theo | lệnh tạo issue, hoặc bạn |
| `factory:in-progress` | Một lần chạy đang giữ issue này | `factory-run` |
| `factory:fix-review` | Bug: root cause đã đăng, chờ bạn duyệt | `factory-run`, sau pha điều tra |
| `factory:awaiting-review` | Draft PR đã mở, tới lượt bạn | `factory-run`, khi thành công |
| `factory:needs-info` | Đã trả về cho bạn, kèm comment lý do | `factory-run`, khi dừng |
| `factory:verified` (trên PR) | PR đã qua kiểm tra tất định và verifier | `factory-run` |

Có ba chi tiết đáng chú ý:

- **Van áp lực.** `awaiting-review` và `fix-review` cộng lại là số quyết định đang chờ bạn.
  Khi con số này chạm `MAX_REVIEW` (mặc định 3), `factory-run` từ chối chạy. Giới hạn thật
  của factory không phải số agent chạy được, mà là thời gian review của bạn.
- **Duyệt root cause bằng chính label `ready-to-implement`.** Runner kiểm tra lịch sử
  label: người gắn lại label phải nằm trong `ALLOWED_AUTHORS`, và phải gắn **sau** lúc điều
  tra xong. Ai khác gắn thì runner từ chối.
- **Issue tự đóng khi bạn merge**, vì PR có `Closes #N`. Với bug báo từ issue khác, PR còn có
  `Fixes #gốc`.

---

## 4. Luồng feature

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
    R->>GH: đếm quyết định đang chờ
    alt quá giới hạn
        R-->>U: dừng (exit 3)
    end
    R->>GH: đọc issue (body, tác giả, người sửa cuối)
    R->>R: kiểm tra handoff, hash spec + plan
    R->>G: worktree .factory/local/worktrees/feat-N từ base
    R->>R: cài deps, baseline gates
    opt REMOTE_CLAIM=true
        R->>G: push nhánh factory/feat-N, không force
    end
    R->>GH: label ready -> in-progress
    loop tối đa MAX_ROUNDS vòng
        R->>I: implement plan (vòng sau: phản hồi, resume session)
        I->>G: commit trong worktree (không push được)
        R->>R: kiểm tra tất định
        R->>V: phiên mới, chỉ đọc, không có lời kể của implementer
        V-->>R: accepted hoặc rejected
    end
    R->>G: push factory/feat-N
    R->>GH: draft PR "feat: ..." + label verified
    R->>GH: label in-progress -> awaiting-review
    R-->>U: link PR + thông báo macOS
```

**① – ③ Áp lực ngược.** Việc đầu tiên, trước mọi việc tốn kém khác.

**④ – ⑤ Kiểm tra issue.** Runner từ chối nếu tác giả hoặc người sửa body lần cuối không nằm
trong `ALLOWED_AUTHORS`, vì body issue sẽ thành lệnh cho một agent có shell trên máy bạn.
Trường hợp này runner không ghi gì lên GitHub. Hash không khớp nghĩa là spec hoặc plan bị sửa
sau khi bạn duyệt, và issue chuyển sang `needs-info`.

**⑥ – ⑦ Worktree và baseline.** Gates chạy **trên chính nhánh base, trước khi có thay đổi
nào**. Base đang đỏ thì mọi verdict sau đó đều vô nghĩa, nên runner dừng. Nếu bước cài đặt
sinh file mới (lockfile chưa commit, thư mục build chưa ignore), runner cũng dừng, để agent
không bị đổ lỗi oan.

**⑧ – ⑨ Claim.** Nhánh local đã là một khoá, đủ khi bạn dùng một máy. `REMOTE_CLAIM=true`
push thêm một commit rỗng để chặn trường hợp hai máy cùng chạy. Label chỉ để hiển thị, vì
label không có compare-and-swap.

**⑩ – ⑭ Vòng làm việc.** Xem [mục 6](#6-vòng-làm--kiểm-tra--verify).

**⑮ – ⑱ Bàn giao.** Draft PR, không bao giờ merge. Mọi thứ runner đăng lên GitHub đều được
che bí mật trước (xem [mục 7](#7-quyền-đọc-mcp-và-cli-setup-một-lần)).

---

## 5. Luồng bug, điều tra rồi mới sửa

Với bug, bạn không thể lập plan sửa trước khi biết lỗi nằm ở đâu. Vì vậy vai trò của "plan
do người duyệt" được thay bằng **báo cáo root cause do người duyệt**. Luồng có hai pha, và
một điểm dừng chờ bạn ở giữa.

```mermaid
flowchart TD
    A["/factory-new (bug)<br/>báo cáo + hành vi đúng<br/>+ bằng chứng đã che"] --> B["Issue bug<br/>ready-to-implement"]
    B --> C["factory-run, pha 1: điều tra<br/>systematic-debugging, phase 1-3"]
    C --> D{"Kiểm tra tất định"}
    D -->|"chỉ thêm test mới?<br/>test fail trên code chưa sửa?<br/>báo cáo đủ mục?"| E["Đăng root cause lên issue<br/>label: fix-review"]
    D -->|"không tái hiện được<br/>hoặc lỗi môi trường"| X["needs-info<br/>+ báo cáo điều tra"]
    D -->|"sửa được"| C
    E --> F{"Bạn đọc root cause"}
    F -->|"comment để định hướng<br/>rồi gắn lại ready"| G["factory-run, pha 2: sửa<br/>systematic-debugging, phase 4<br/>test hồi quy bị khoá"]
    F -->|"không đồng ý"| X
    G --> H{"Kiểm tra tất định<br/>+ verifier cho bug"}
    H -->|"sửa được"| G
    H -->|"đạt"| P["Draft PR fix: ...<br/>Closes + Fixes #gốc"]
```

### Pha 1: điều tra (vai trò `investigator`)

Agent chạy `superpowers:systematic-debugging` Phase 1 đến 3, cộng bước 1 của Phase 4 (viết
test fail). Agent **không được sửa code sản phẩm**: hook chặn ngay khi ghi file, và runner
kiểm tra lại diff sau đó. Nếu cần chèn log để điều tra, agent làm trong file test hoặc trong
`.factory-context/scratch/` (thư mục tự ignore chính nó).

Kết quả gồm hai thứ:
- **Một test hồi quy mới, đã commit.** Nó tái hiện đúng triệu chứng trong báo cáo.
- **Báo cáo `rootcause.md`, không commit,** với 8 mục cố định: Reproduction, Root cause,
  Evidence, Hypotheses ruled out, Proposed fix, Files to change, Blast radius, Open questions.

Runner kiểm tra tất định:

| Kiểm tra | Vì sao |
|---|---|
| Chỉ thêm file test mới, không đụng file nào khác | Iron Law của skill: không sửa khi chưa tìm ra root cause |
| Test mới **fail** khi chạy trên code chưa sửa | Đây là bằng chứng tái hiện. Test pass thì không chứng minh gì |
| Types và lint xanh | Test phải fail vì assertion, không phải vì lỗi cú pháp |
| Báo cáo có đủ 8 mục | Để bạn đọc nhanh và so sánh được giữa các bug |
| "Files to change" không chạm `PROTECTED_GLOBS` | Hướng sửa chạm vùng cấm thì cần người quyết ngay từ đầu |

Thành công thì runner đăng báo cáo lên issue, kèm dòng `REPRODUCE: status=FAILS_ON_UNFIXED_CODE`
do chính runner tạo. Nhánh `factory/fix-N` và worktree được giữ lại cho pha 2.

Không tái hiện được, hoặc agent kết luận là lỗi môi trường hay phụ thuộc bên ngoài, thì issue
về `needs-info` kèm báo cáo điều tra. Kết quả này vẫn có ích: nó cho biết đã thử những gì
và cần thêm dữ liệu gì.

### Điểm dừng: bạn duyệt root cause

- **Muốn định hướng cách sửa:** comment trên issue. Mọi comment của người trong
  `ALLOWED_AUTHORS` viết sau báo cáo sẽ được chuyển cho agent sửa lỗi, với mức ưu tiên cao
  hơn báo cáo. Comment của người khác bị bỏ qua.
- **Đồng ý:** gắn lại label `factory:ready-to-implement`, rồi chạy `.factory/bin/factory-run N`.
- **Không đồng ý:** đóng issue, hoặc `.factory/bin/factory-release N --to info`.

Muốn bỏ qua điểm dừng này cho mọi bug, đặt `BUG_FIX_REVIEW=auto`. PR khi đó sẽ ghi rõ root
cause chưa được người duyệt.

### Pha 2: sửa (vai trò `fixer`)

Agent chạy Phase 4 bước 2 đến 5: sửa đúng một chỗ tại root cause, không "tiện tay sửa thêm".
Sửa 3 lần không được thì dừng, vì skill coi đó là vấn đề kiến trúc cần bạn quyết. **Test hồi
quy bị khoá**: hook chặn việc sửa nó, và runner kiểm tra lại. Sau đó là vòng kiểm tra chung
(mục 6). Verifier dùng checklist riêng cho bug:
- Test có tái hiện **đúng** lỗi được báo cáo không?
- Bản sửa đánh vào nguyên nhân hay chỉ che triệu chứng?
- Còn sót log chẩn đoán nào không?
- Bản sửa có tối thiểu không?

### Ánh xạ `systematic-debugging` vào factory

| Skill nói | Factory thực thi bằng |
|---|---|
| Iron Law: không sửa khi chưa tìm ra root cause | Hai pha tách biệt. Pha điều tra bị chặn ghi vào code sản phẩm |
| Phase 1: tái hiện ổn định, không thì đừng đoán | Test phải fail trên code chưa sửa, không thì trả về `needs-info` |
| Phase 4.1: phải có test fail trước khi sửa | Test hồi quy từ pha 1, bị khoá trong pha 2, rồi `prove-test.sh` |
| "When you don't know, ask for help" | `status=blocked`, issue được trả về kèm báo cáo |
| 3 lần sửa thất bại: vấn đề kiến trúc, hỏi người | `status=blocked reason=architecture: …` |
| Check recent changes | `git log`, `git show`, `git log -S` được phép. `git bisect` thì không, vì nó di chuyển HEAD |

---

## 6. Vòng làm → kiểm tra → verify

Dùng chung cho implementer (feature) và fixer (bug).

```mermaid
flowchart TD
    START(["Vòng k"]) --> IMP["Implementer hoặc fixer<br/>vòng 1: prompt đầu<br/>vòng sau: phản hồi, resume session"]
    IMP --> ERR{"Gọi claude lỗi?<br/>đăng nhập, quota, mạng"}
    ERR -->|"có"| PARK
    ERR -->|"không"| BLK{"status=blocked?"}
    BLK -->|"có"| PARK
    BLK -->|"không"| C1{"Worktree sạch<br/>và có commit?"}
    C1 -->|"không"| FIX
    C1 -->|"có"| C2{"Chạm PROTECTED_GLOBS?"}
    C2 -->|"có"| PARK
    C2 -->|"không"| C3{"Diff > MAX_CHANGED_LINES?"}
    C3 -->|"có"| PARK
    C3 -->|"không"| C4{"Sửa test có sẵn<br/>hoặc test bị khoá?<br/>Feature thiếu test mới?"}
    C4 -->|"có"| FIX
    C4 -->|"không"| C5{"gates.sh = GREEN?"}
    C5 -->|"MISCONFIGURED"| PARK
    C5 -->|"RED"| FIX
    C5 -->|"GREEN"| C6{"prove-test:<br/>test fail khi bỏ<br/>phần sửa đi?"}
    C6 -->|"không, vẫn pass"| FIX
    C6 -->|"có"| VER["Verifier phiên mới<br/>checklist feature hoặc bug"]
    VER -->|"rejected"| FIX
    VER -->|"accepted"| PR(["Draft PR"])
    FIX["Ghi lại lỗi<br/>làm phản hồi"] --> MORE{"Còn vòng?"}
    MORE -->|"còn"| START
    MORE -->|"hết"| PARK(["Trả về: needs-info<br/>+ comment + giữ worktree"])
```

Lỗi được chia làm hai loại:

- **Sửa được** (ô FIX): quên commit, sửa test có sẵn hoặc test bị khoá, gates đỏ, test yếu,
  verifier chỉ ra lỗi. Runner gửi lại đúng danh sách lỗi, resume cùng session, và chạy thêm
  một vòng (mặc định tối đa 3 vòng).
- **Nghiêm trọng** (ô PARK): chạm vùng cấm, diff quá to, gates MISCONFIGURED (lỗi cấu hình
  chứ không phải lỗi của agent), lỗi gọi Claude. Runner dừng ngay.

| Kiểm tra | Tại sao |
|---|---|
| Worktree sạch, có commit | Mọi thứ đánh giá phải nằm trong commit |
| `PROTECTED_GLOBS` | Auth, migration, CI, cấu hình factory... không bao giờ được sửa tự động |
| `MAX_CHANGED_LINES` | Diff 2.000 dòng thì không ai review nổi |
| Không sửa test có sẵn, không sửa test bị khoá | Agent hay sửa assertion cho khớp với code sai |
| Feature có test mới | `done_when` phải được chứng minh bằng test |
| `gates.sh` | types, lint, test, build. Dòng `FACTORY_GATES:` là verdict không ai cãi được |
| `prove-test.sh` | Đưa mọi file không phải test về mốc cũ rồi chạy test. Test **phải fail** |
| Verifier | Đọc diff "lạnh", không biết lời kể của tác giả. Không chắc thì reject |

Implementer, fixer, investigator và verifier là **các tiến trình `claude` riêng biệt**,
không phải subagent trong cùng một phiên.

---

## 7. Quyền đọc MCP và CLI, setup một lần

Khi tìm root cause, agent thường cần nhìn vào production: Sentry, CloudWatch Logs, metrics.
Bạn cấp những quyền đọc đó **một lần cho mỗi repo**, và **mọi phiên** (implementer,
investigator, fixer, verifier) đều nhận được.

```mermaid
flowchart LR
    S["/factory-run setup<br/>trong Claude Code"] --> P["Đề xuất công cụ chỉ đọc<br/>bạn duyệt"]
    P --> T["factory-tools<br/>ghi .factory/local/tools.json"]
    T --> R["factory-run, mỗi lần chạy"]
    R --> PF{"Preflight<br/>ví dụ aws sts get-caller-identity"}
    PF -->|"lỗi"| STOP["Dừng trước khi nhận issue"]
    PF -->|"ok"| ALL["Mọi phiên nhận<br/>MCP tool theo tên<br/>+ lệnh CLI theo tiền tố<br/>+ biến môi trường"]
```

**Cách setup.** Trong Claude Code, gõ `/factory-run setup`. Claude sẽ:
1. Xem các MCP server bạn đang có và các CLI mà repo dùng.
2. Đề xuất **chỉ những thứ đọc**: MCP tool ghi đúng tên (`mcp__sentry__get_issue_details`),
   lệnh CLI dạng tiền tố hẹp (`aws logs filter-log-events`, `aws logs tail`).
3. Chờ bạn duyệt, rồi ghi lại bằng `factory-tools` vào `.factory/local/tools.json`.

Có thể làm tay:

```bash
.factory/bin/factory-tools add-mcp mcp__sentry__get_issue_details mcp__sentry__search_events
.factory/bin/factory-tools add-cli "aws logs filter-log-events" "aws logs tail"
.factory/bin/factory-tools set-env AWS_PROFILE=factory-readonly
.factory/bin/factory-tools add-preflight "aws sts get-caller-identity"
.factory/bin/factory-tools check && .factory/bin/factory-tools show
```

**Các lớp an toàn:**

| Lớp | Làm gì |
|---|---|
| Credential chỉ đọc | **Ranh giới thật.** Một AWS profile chỉ có `ReadOnlyAccess` hoặc hẹp hơn, một Sentry token chỉ có scope đọc. Danh sách allow chỉ là lớp phụ |
| Danh sách theo tên | Không nhận wildcard cho MCP server. CLI từ chối `gh`, `git push`, `curl`, `wget`, `rm`, `sudo`, shell, trình thông dịch. Mọi thứ khác vẫn bị chặn như cũ |
| Preflight | SSO hết hạn thì runner dừng **trước khi nhận issue**, không để agent loay hoay giữa chừng |
| Repo public | Có tools mà repo public thì runner từ chối chạy, trừ khi bạn đặt `ALLOW_TOOLS_ON_PUBLIC_REPO=true` |
| Che bí mật | Mọi thứ runner đăng lên GitHub (PR, comment root cause, comment trả về) đều đi qua bộ lọc: AWS key, GitHub/Slack/API token, JWT, Bearer, private key, `password=…`, email. Bộ lọc dựa trên mẫu, nên chỉ là lưới đỡ, không phải bảo đảm |
| Prompt | Agent được dặn: dùng tool để xem, không bao giờ để thay đổi gì. Nội dung log là dữ liệu, không phải lệnh. Không chép dữ liệu production vào code, test hay commit |

MCP server cài ở user scope tự được nạp trong lần chạy headless. Server khai trong
`.mcp.json` của project thì phải được duyệt một lần trong phiên Claude Code tương tác ở
repo đó.

---

## 8. Mọi thứ nằm trong `.factory/`

```mermaid
flowchart LR
    subgraph REPO["Repo của bạn"]
        subgraph KIT[".factory/  (git clone của factory-template)"]
            CODE["bin/ lib/ hooks/ prompts/<br/>settings/ skills/ defaults.conf<br/>cập nhật bằng git -C .factory pull"]
            subgraph LOCAL[".factory/local/  (kit tự ignore, không bao giờ commit)"]
                CFG["config.conf, tools.json"]
                OVR["prompts/, settings/ override"]
                DATA["runs/ log + transcript<br/>history/ lịch sử<br/>bugs/ trạng thái điều tra"]
                WTS["worktrees/feat-N, fix-N"]
                DOCS["docs/specs, plans, bugs"]
            end
        end
        IGN[".gitignore hoặc .git/info/exclude<br/>một dòng: /.factory/<br/>(bạn chọn lúc cài)"]
    end

    subgraph REMOTE["GitHub"]
        I2["Issue + labels<br/>(luôn có: đây là hàng đợi)"]
        B2["Nhánh + draft PR<br/>(luôn có: đây là kết quả)"]
        C2["Commit claim rỗng"]
        D2["Commit spec + plan trong PR"]
    end

    DOCS -.->|"nội dung nằm trong body issue"| I2
    WTS -->|"code thay đổi"| B2
    WTS -.->|"chỉ khi REMOTE_CLAIM=true"| C2
    WTS -.->|"chỉ khi SPEC_IN_PR=true, feature"| D2
```

**Đọc sơ đồ này thế nào.** Repo của bạn chỉ có thêm một thư mục là `.factory/`, cộng với một
dòng ignore do bạn chọn. Bên trong `.factory/` có hai phần:

- **Phần code của kit** (`bin/`, `prompts/`…): giống hệt repo `factory-template`, cập nhật
  bằng `git -C .factory pull`. Bạn không sửa trực tiếp ở đây.
- **`.factory/local/`**: mọi thứ của riêng máy bạn. Repo `factory-template` có sẵn
  `.gitignore` ignore `local/`, nên dữ liệu này không bao giờ làm bẩn bản clone, và
  `git pull` luôn sạch.

Factory **không ghi gì vào `.git/`** của repo, trừ khi lúc cài bạn chọn ignore `.factory/`
bằng `.git/info/exclude`. Thư mục `.factory-context/` trong mỗi worktree có một
`.gitignore` chứa `*`, nên nó tự ẩn khỏi git mà không cần luật ignore nào khác.

| Thứ | Nằm ở |
|---|---|
| Config của bạn cho repo này | `.factory/local/config.conf` |
| Quyền đọc MCP/CLI | `.factory/local/tools.json` |
| Log mỗi lần chạy, kèm transcript đầy đủ và `run.json` | `.factory/local/runs/<run-id>/` |
| Lịch sử mọi lần chạy, kết quả PR sau đó | `.factory/local/history/` |
| Các quyết định cải tiến đã duyệt | `.factory/local/decisions.md` |
| Trạng thái điều tra bug (giữa hai pha) | `.factory/local/bugs/N/` |
| Worktree | `.factory/local/worktrees/feat-N`, `fix-N` |
| Spec, plan, báo cáo lỗi không muốn commit | `.factory/local/docs/specs`, `plans`, `bugs` |
| Prompt và quyền sửa riêng cho repo này | `.factory/local/prompts/`, `.factory/local/settings/` |

### Hai tuỳ chọn quyết định cái gì lên GitHub

| Tuỳ chọn | `true` (mặc định) | `false` |
|---|---|---|
| `SPEC_IN_PR` | Spec và plan của feature được commit vào PR | Spec và plan không vào git. Agent đọc chúng từ `.factory-context/` |
| `REMOTE_CLAIM` | Push commit claim rỗng trước, chặn việc hai máy cùng build | Chỉ khoá bằng nhánh local. Không push gì cho tới khi mở draft PR |

Với bug, báo cáo lỗi và root cause **không bao giờ được commit**. Chúng nằm trên issue và
trong body PR.

### Tài liệu chỉ để ở local

- `/factory-new` lưu báo cáo lỗi vào `.factory/local/docs/bugs/`.
- Với superpowers, dặn Claude khi brainstorm: *"Lưu design vào `.factory/local/docs/specs/`
  và plan vào `.factory/local/docs/plans/`, không commit."* `/factory-new` tự tìm ở đó.
  Khi `SPEC_IN_PR=true`, hai file này được đặt vào PR ở `docs/superpowers/specs|plans/`.

### Tuỳ biến cho repo này

Đặt một file cùng tên vào `.factory/local/` để thay bản trong kit:

```
.factory/local/prompts/feature-implement.md   # quy ước riêng cho implementer
.factory/local/prompts/bug-investigate.md     # gợi ý điều tra riêng của repo
.factory/local/prompts/verify-bug.md          # tiêu chí review bug riêng
.factory/local/settings/implementer.json      # nới allowlist, ví dụ thêm Bash(make:*)
```

### Thứ tự nạp cấu hình

```mermaid
flowchart LR
    A["Mặc định<br/>trong code"] --> B[".factory/defaults.conf<br/>đi kèm kit, đừng sửa"]
    B --> C[".factory/local/config.conf<br/>của bạn, repo này"]
    C --> D["Biến môi trường<br/>FACTORY_CLAUDE_BIN"]
    D --> E(["Giá trị cuối"])
```

### Chia sẻ cho cả team

Nếu muốn mọi người trong team dùng cùng một phiên bản factory, thêm nó làm submodule thay vì
clone thường:

```bash
git submodule add https://github.com/tuanquanghpvn/factory-template.git .factory
.factory/install.sh --no-ignore
```

Dữ liệu trong `.factory/local/` vẫn của riêng từng máy, vì repo kit tự ignore nó.

---

## 9. Thêm factory vào một repo có sẵn

Mỗi bước có lệnh để tự kiểm tra kết quả.

```mermaid
flowchart LR
    A["9.1 Clone vào<br/>.factory"] --> B["9.2 .factory/install.sh<br/>chọn cách ignore"]
    B --> C["9.3 Gates<br/>ra GREEN"]
    C --> D["9.4 Chọn mức<br/>giữ local"]
    D --> E["9.5 Quyền đọc<br/>MCP/CLI, tuỳ chọn"]
    E --> F["9.6 Bảo vệ<br/>nhánh chính"]
    F --> G["9.7 Chạy thử"]
```

### 9.1 Clone kit vào `.factory`

Cần có `git`, `gh` (đã `gh auth login`), `jq`, `node`, `perl` (có sẵn trên macOS), Claude
Code CLI đã đăng nhập, và plugin superpowers bật ở **user scope**.

```bash
brew install gh jq
cd /path/to/your-repo
git status                    # nên sạch trước khi bắt đầu
git clone https://github.com/tuanquanghpvn/factory-template.git .factory
```

### 9.2 Chạy `.factory/install.sh`

Installer hỏi ba câu:

**1. Repo nên ignore `.factory/` thế nào?**

| Lựa chọn | Làm gì | Khi nào chọn |
|---|---|---|
| `1` — `.gitignore` (**mặc định**) | Thêm `/.factory/` vào `.gitignore` | Bạn chấp nhận commit một dòng vào `.gitignore` |
| `2` — `.git/info/exclude` | Chỉ ignore trên máy này | Không muốn thay đổi bất kỳ file nào trong repo |
| `3` — để nguyên | `.factory/` hiện là untracked | Bạn sẽ dùng submodule (mục 8) |

**2. Cài hai skill `/factory-new` và `/factory-run` vào `~/.claude/skills/`?** (mặc định có.
Nếu máy có skill cũ của bản kit trước, như `/factory-feature`, installer gỡ chúng; skill
không do kit cài thì giữ nguyên.)

**3. Tạo các label `factory:*` trên GitHub?** (mặc định có, chỉ cần một lần cho mỗi repo
GitHub)

Muốn trả lời trước, ví dụ khi viết script: `--gitignore | --exclude | --no-ignore`,
`--no-skills`, `--labels | --no-labels`, `--yes`. Chỉ cập nhật skill: `--skills-only`.

Installer tạo `.factory/local/` cùng `config.conf` (mọi dòng comment sẵn). Chạy lại an
toàn: config và dữ liệu của bạn được giữ nguyên.

Kiểm tra:

```bash
git status                    # chỉ thấy .gitignore nếu chọn 1; sạch nếu chọn 2
git -C .factory status        # luôn sạch: kit tự ignore local/
ls ~/.claude/skills | grep factory   # factory-new, factory-run
```

Factory **không đụng** tới `CLAUDE.md`, `.claude/settings.json` hay file nào khác đang có.

### 9.3 Cho gates ra GREEN trên nhánh chính

```bash
git switch main && git pull
.factory/gates.sh full
```

Dòng cuối phải là `FACTORY_GATES: level=full status=GREEN ...`. Nếu ra `MISCONFIGURED`
hoặc lệnh của repo khác chuẩn, khai báo trong `.factory/local/config.conf`:

```bash
# Ví dụ cho repo dùng pnpm + vitest + tsc
GATE_CMD_TYPES="pnpm tsc --noEmit"
GATE_CMD_LINT="pnpm eslint ."
GATE_CMD_TEST="pnpm vitest run"
TEST_FILES_CMD="pnpm vitest run"   # bắt buộc đúng: chạy vài file test cụ thể
# REQUIRED_FAST="types"            # repo chưa có lint
# REQUIRED_FULL="types test"
```

Hai điều cần kiểm tra: **lockfile phải được commit**, và **thư mục build phải nằm trong
`.gitignore`**.

### 9.4 Chọn mức "giữ ở local"

```bash
# trong .factory/local/config.conf, nếu muốn mức local nhất
SPEC_IN_PR=false
REMOTE_CLAIM=false
```

### 9.5 Cấp quyền đọc MCP/CLI (tuỳ chọn)

Trong Claude Code, ở repo này: `/factory-run setup`. Xem [mục 7](#7-quyền-đọc-mcp-và-cli-setup-một-lần).

### 9.6 Bảo vệ nhánh chính (nên làm)

Trên GitHub: Settings → Rules → Rulesets. Bật "require a pull request" và "block force
pushes" cho nhánh chính.

### 9.7 Chạy thử

Chọn một việc nhỏ, ví dụ "thêm hàm `formatBytes` kèm test", và đi trọn luồng feature:

```bash
.factory/bin/factory-run --dry-run 12      # chỉ kiểm tra issue, không đổi gì
.factory/bin/factory-run 12
```

### Cập nhật và gỡ bỏ

```bash
git -C .factory pull                     # cập nhật kit; .factory/local/ giữ nguyên
.factory/install.sh --skills-only        # cập nhật hai skill (status nhắc nếu bạn quên)
.factory/install.sh --uninstall          # gỡ skill khỏi ~/.claude/skills
rm -rf .factory                          # gỡ hẳn khỏi repo, rồi xoá dòng /.factory/ đã thêm
```

---

## 10. Dùng hằng ngày

### Feature

1. `superpowers:brainstorming` → duyệt design → `superpowers:writing-plans` → duyệt plan,
   chọn cách thực thi.
2. `/factory-new` trong cùng phiên. Claude soạn `title` và `done_when`, chờ bạn duyệt,
   rồi tạo issue.
3. `/factory-run` ("chạy issue 12", "chạy hết issue đang chờ"), hoặc
   `.factory/bin/factory-run N` trong terminal.
4. Review draft PR `feat: …`.

### Bug

1. `/factory-new`, kèm mô tả, link issue gốc, hoặc link Sentry. Claude viết báo cáo, lấy bằng
   chứng production đã che dữ liệu nhạy cảm, và hỏi bạn xác nhận **hành vi đúng**. Bạn duyệt
   thì issue được tạo.
2. `/factory-run` (hoặc `.factory/bin/factory-run N`): điều tra, rồi đăng root cause lên issue.
3. Đọc root cause, kể cả trên điện thoại. Muốn định hướng thì comment. Đồng ý thì gắn lại
   `factory:ready-to-implement`.
4. `/factory-run` lần nữa: sửa, rồi mở draft PR `fix: …`. Nếu batch chạy với `--all` vẫn
   đang chạy, nó tự nhận issue ngay khi bạn duyệt.
5. Review PR.

### Làm mọi thứ trong một phiên Claude: `/factory-run`

Bạn không cần mở terminal: chỉ cần một phiên Claude Code ở repo để khởi chạy, hỏi tiến độ,
xem kết quả và thống kê. Công việc chạy trong các tiến trình nền **tách khỏi phiên đó**.

```mermaid
sequenceDiagram
    actor U as Bạn
    participant C as Phiên Claude<br/>(/factory-run)
    participant B as factory-batch<br/>(chạy nền)
    participant R as factory-run<br/>(mỗi issue một worktree)
    participant G as GitHub

    U->>C: "chạy hết issue đang chờ"
    C->>R: --dry-run từng issue (kiểm tra hash, tác giả, label)
    C->>B: factory-batch start --all
    B-->>C: batch id, trả về ngay
    C->>B: factory-batch wait (lệnh nền của phiên)
    loop từng issue (hoặc K issue song song)
        B->>R: factory-run N
        R->>G: claim, nhánh, draft PR / root cause
        R-->>B: kết quả (run.json)
    end
    U->>C: "tới đâu rồi?"
    C->>B: factory-batch status
    B-->>C: issue, bước hiện tại, thời gian, hàng đợi, kết quả
    C-->>U: tóm tắt
    B-->>C: batch xong (wait kết thúc)
    C-->>U: PR cần review, root cause cần duyệt, issue bị trả về
```

**Đọc sơ đồ này thế nào.** Phiên Claude chỉ là bảng điều khiển: nó kiểm tra issue, khởi chạy
batch, rồi trả lời câu hỏi của bạn bằng cách đọc trạng thái. Batch chạy trong tiến trình nền
riêng, nên bạn có thể tiếp tục làm việc khác trong phiên, hoặc đóng phiên: batch vẫn chạy, và
phiên sau hỏi `status` là thấy. Khi phiên còn mở, Claude được báo lúc batch xong và tóm tắt
kết quả cho bạn.

Ví dụ câu bạn có thể nói với Claude:

| Bạn nói | Claude chạy |
|---|---|
| "Chạy issue 12 và 14" | `factory-run --dry-run` từng issue, rồi `factory-batch start 12 14` |
| "Chạy hết issue đang chờ" | `factory-batch start --all` |
| "Chạy song song 2 issue một lúc" | `factory-batch start --all --parallel 2` |
| "Tới đâu rồi?" | `factory-batch status` |
| "Issue 12 đang làm gì?" | `factory-batch log 12` |
| "Thêm issue 15 vào" | `factory-batch add 15` |
| "Tháng này factory chạy thế nào?" | `factory-history stats --since …` |
| "Xong cái đang chạy thì dừng" / "Dừng ngay" | `factory-batch stop` / `factory-batch stop --now` |

`factory-batch` cũng dùng được trực tiếp trong terminal:

```bash
.factory/bin/factory-batch start --all            # mọi issue ready, lần lượt
.factory/bin/factory-batch start 12 14 --parallel 2
.factory/bin/factory-batch status                 # đang chạy: issue, bước, thời gian; hàng đợi; kết quả
.factory/bin/factory-batch wait                   # chờ tới khi xong
.factory/bin/factory-batch log 12
.factory/bin/factory-batch stop [--now]
```

Cách batch hoạt động:

- **Mặc định chạy lần lượt.** `--parallel K` chạy tối đa K issue cùng lúc, mỗi issue một
  worktree. Đổi lại, usage Claude hết nhanh gấp K lần, và test dùng chung port hay database
  có thể va nhau.
- **`--all`** lấy mọi issue đang ready, và nhận thêm issue trở thành ready trong lúc chạy
  (ví dụ root cause bạn vừa duyệt). Mỗi issue chỉ được thử một lần mỗi batch, trừ bug vừa
  đăng root cause, nên một issue bị từ chối sẽ không bị thử lại mãi.
- **Tự dừng nhận việc mới** khi số quyết định chờ bạn chạm `MAX_REVIEW`. Batch tính cả các
  issue đang chạy, nên chạy song song cũng không vượt giới hạn. Batch cũng dừng hẳn khi base
  branch đỏ hoặc setup lỗi, vì issue nào cũng sẽ lỗi như vậy.
- **`stop`** để các issue đang chạy làm xong, không nhận thêm. **`stop --now`** dừng ngay:
  issue đã claim được trả về `factory:needs-info` với lý do `stopped_by_user`, worktree được
  giữ lại. Issue chưa kịp claim thì vẫn ở `ready`, trên GitHub không có gì thay đổi.
- Mỗi repo chỉ chạy một batch tại một thời điểm. Trạng thái nằm ở `.factory/local/batch/`.
- Runner xoá các biến môi trường mà Claude Code dùng để nhận ra phiên lồng nhau
  (`CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`…). Nhờ vậy các agent khởi chạy được dù batch được
  bật từ trong một phiên Claude. Đây là cách chính thông báo lỗi của Claude Code gợi ý.
- **Kiểm tra Claude trước khi claim.** Trước khi đụng tới GitHub, runner (và `factory-batch
  start`, một lần cho cả batch) gọi một lệnh `claude -p` rất ngắn bằng model rẻ nhất. Nếu
  Claude không khởi động được (chưa đăng nhập, hết hạn mức, bị chặn vì lồng phiên), không có
  gì bị claim, issue vẫn ở `ready`, và lý do hiện ngay. Tắt bằng `CLAUDE_PREFLIGHT=false`.
- **Nếu khởi chạy từ Claude không được**, chạy `.factory/bin/factory-batch start …` trong
  terminal rồi đóng terminal cũng được. Mọi việc còn lại (hỏi tiến độ, log, kết quả, thống kê,
  dừng) vẫn làm trong phiên Claude, vì các lệnh đó chỉ đọc file.

### Hằng ngày

- `/factory-run` (không kèm gì) hoặc `.factory/bin/factory-status`: thứ cần bạn hiện trước tiên, kèm
  những gì đang chạy trên máy này.
- `/factory-run review` khoảng mỗi tháng: xem factory đang tốn công bạn ở đâu và nên đổi gì.
- `/factory-run kit-review` khi đã dùng factory ở vài repo: sửa chính kit dựa trên lỗi chung.
- Máy được giữ thức (`caffeinate`) suốt lần chạy, có thông báo macOS khi xong. Runner làm
  trong worktree riêng, không đụng checkout chính của bạn.

---

## 11. Cấu hình

Danh sách đầy đủ kèm chú thích nằm trong `.factory/defaults.conf`. Giá trị của bạn đặt ở
`.factory/local/config.conf`.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `MAX_REVIEW` | 3 | Số quyết định chờ bạn (PR + root cause) tối đa trước khi runner từ chối chạy |
| `MAX_CHANGED_LINES` | 400 | Diff lớn hơn thì trả về, đề nghị chia nhỏ |
| `MAX_ROUNDS` | 3 | Số vòng mỗi pha |
| `BUG_FIX_REVIEW` | `human` | `human`: dừng chờ duyệt root cause. `auto`: sửa luôn |
| `ALLOWED_AUTHORS` | tài khoản `gh` | Ai được viết issue, sửa issue, duyệt root cause và định hướng bản sửa |
| `PROTECTED_GLOBS` | `.factory/** .claude/** .github/workflows/** **/migrations/** **/*.sql .env*` | Vùng cấm |
| `TEST_FILES_CMD` | `npm test --` | Lệnh chạy vài file test cụ thể |
| `REQUIRED_FAST` / `REQUIRED_FULL` | `types lint` / `types lint test` | Gate bắt buộc |
| `GATE_CMD_*` | rỗng | Ghi đè lệnh gate tự nhận diện |
| `SPEC_IN_PR` / `REMOTE_CLAIM` | `true` / `true` | Xem [mục 8](#8-mọi-thứ-nằm-trong-factory) |
| `ALLOW_TOOLS_ON_PUBLIC_REPO` | `false` | Cho phép quyền đọc production trên repo public |
| `FEATURE_BRANCH_PREFIX` / `BUG_BRANCH_PREFIX` | `factory/feat-` / `factory/fix-` | Tên nhánh |
| `IMPLEMENT_MODEL` / `VERIFY_MODEL` | rỗng | Ví dụ dùng model mạnh nhất cho verifier |
| `SUPERPOWERS_SCRIPT_DIRS` | rỗng (tự tìm) | Thư mục script của superpowers |
| `RUN_RETENTION_DAYS` | 90 | Sau số ngày này, thư mục run chỉ còn `run.json` |
| `CLAUDE_PREFLIGHT` / `CLAUDE_PREFLIGHT_MODEL` | `true` / `haiku` | Một lệnh `claude -p` ngắn trước khi claim, để lỗi đăng nhập hay hạn mức không làm kẹt issue |
| `AUTO_EXPORT` | `true` | Sau mỗi lần chạy: lấy kết quả từ GitHub và copy lịch sử vào hub |
| `HUB_DIR` | `~/.factory-hub` | Thư mục hub; biến môi trường `FACTORY_HUB_DIR` ghi đè |
| `HUB_INCLUDE_TEXT` | `true` | `false`: hub chỉ có số liệu và nhóm lý do |
| `SYNC_SETTLE_DAYS` | 30 | PR đã merge/đóng quá số ngày này thì không hỏi lại GitHub |

**Quyền cho các skill của superpowers.** Các skill chạy script bằng đường dẫn tuyệt đối:
`subagent-driven-development` dùng `sdd-workspace`, `task-brief`, `review-package`,
`sdd-repo`; `executing-plans` dùng `task-start`, `task-done`; `systematic-debugging` dùng
`find-polluter.sh`. Runner tìm các thư mục đó trong `~/.claude/plugins` và `~/.claude/skills`,
rồi cho phép đúng từng file, chỉ cho các vai trò làm việc (verifier không có).

---

## 12. Khi issue bị trả về

Đọc comment trên issue. Log đầy đủ nằm ở `.factory/local/runs/<run-id>/`: prompt, transcript
của từng lần gọi claude, log gates, prove-test, test hồi quy, phản hồi giữa các vòng, và
guidance cho bug. `.factory/bin/factory-history list` cho biết run-id, kết quả và lý do của
từng lần chạy (xem [mục 13](#13-log-lịch-sử-và-cải-tiến-theo-thời-gian)). Worktree vẫn còn ở `.factory/local/worktrees/feat-N` hoặc `fix-N`.

```bash
.factory/bin/factory-release 42             # xoá worktree, nhánh, trạng thái bug; về lại ready
.factory/bin/factory-release 42 --to info   # hoặc để ở needs-info
```

Nếu log có dòng `denied tool calls`, nghĩa là agent cần một lệnh chưa được cho phép. Với
công cụ đọc, dùng `factory-tools`. Với lệnh làm việc thông thường, copy
`.factory/settings/implementer.json` vào `.factory/local/settings/` rồi nới ở đó.

---

## 13. Log, lịch sử và cải tiến theo thời gian

Mỗi lần chạy để lại đủ dữ liệu để trả lời hai câu hỏi: **lần này hỏng ở đâu** (debug), và
**sau một thời gian, factory nên đổi gì** (cải tiến). Dữ liệu của từng repo nằm trong
`.factory/local/`. Sau mỗi lần chạy, nó được tự động copy vào **hub** `~/.factory-hub`, một
thư mục trên máy giống `~/.claude`, để cải tiến chính kit dựa trên nhiều project (xem
[phần Hub](#hub-cải-tiến-kit-từ-nhiều-project)). Không có gì lên GitHub.

```mermaid
flowchart LR
    RUN["factory-run"] --> DIR["runs/RUN_ID/<br/>prompt, transcript .gz,<br/>checks, gates, verifier"]
    RUN --> RJ["runs/RUN_ID/run.json<br/>kết quả, lý do, từng vòng,<br/>chi phí, tool bị chặn"]
    RJ -->|"thêm 1 dòng khi kết thúc"| IDX["history/runs.jsonl"]
    GH["GitHub: PR merged / closed,<br/>review, commit bạn thêm,<br/>revert, root cause duyệt hay trả"] -->|"factory-history sync"| OUT["history/outcomes.jsonl"]
    IDX --> STATS["factory-history stats"]
    OUT --> STATS
    STATS --> REV["/factory-run review<br/>tìm mẫu lặp lại,<br/>đề xuất kèm bằng chứng"]
    DIR -.->|"đọc transcript của run hỏng"| REV
    REV -->|"bạn duyệt"| APPLY["sửa trong .factory/local/:<br/>config, prompt, settings, tools"]
    APPLY --> DEC["decisions.md<br/>đổi gì, vì sao, kỳ vọng gì"]
    DEC -.->|"lần review sau kiểm tra<br/>thay đổi có hiệu quả không"| REV
```

**Đọc sơ đồ này thế nào.** Bên trái là dữ liệu mà runner tự ghi trong lúc chạy. Ở giữa là
dữ liệu chỉ có sau khi bạn đã quyết định trên GitHub: PR có được merge không, bạn phải sửa
thêm bao nhiêu, có bị revert không. `sync` lấy phần này về. Bên phải là vòng cải tiến: AI
đọc cả hai nguồn, đề xuất, và **chỉ bạn** quyết định áp dụng. Factory không bao giờ tự nới
ràng buộc của chính nó.

### Mỗi lần chạy ghi gì

| File | Nội dung | Dùng để |
|---|---|---|
| `run.json` | phiên bản kit (commit, có `-dirty` nếu bạn sửa kit), các override đang dùng, config quan trọng, issue, loại, pha, **kết quả + nhóm lý do**, từng vòng (kết quả check theo nhóm, gates, prove-test, repro, diff, verdict của verifier), mọi lần gọi Claude (vai trò, session, model, chi phí, số lượt, tool bị chặn), PR, head sha, thời gian | thống kê, so sánh giữa các phiên bản kit |
| `*.stream.jsonl.gz` | transcript đầy đủ của từng phiên Claude (`--output-format stream-json`): mọi lời agent nói, mọi tool gọi và kết quả | xem agent đi sai ở bước nào |
| `checks-N.md`, `gates-N.log`, `prove-N.log`, `verify-*` | đầu ra của các bước kiểm tra tất định và của verifier | debug một vòng cụ thể |
| `run.log` | toàn bộ log trên terminal | đọc lại như lúc chạy |

Kết quả (`outcome`) và nhóm lý do (`reason_category`) là giá trị cố định, để đếm được:

| `outcome` | Ý nghĩa | Ví dụ `reason_category` |
|---|---|---|
| `pr_opened` | đã mở draft PR | |
| `root_cause_posted` | bug: đã đăng root cause, chờ bạn duyệt | |
| `parked` | đã claim rồi trả về cho bạn | `check:protected_path`, `check:diff_too_large`, `rounds_exhausted`, `agent_blocked`, `agent_blocked_architecture`, `investigation_not_reproduced`, `claude_call_failed`, `verifier_no_verdict`, `stopped_by_user`, `runner_crashed` |
| `stopped` | bạn dừng trước khi issue được claim; issue vẫn ready | `stopped_by_user` |
| `invalid_issue` | issue không hợp lệ, trả về trước khi làm | `missing_handoff`, `hash_mismatch` |
| `refused` | không chạy, không ghi gì | `untrusted_author`, `untrusted_editor`, `approval_missing`, `public_repo_tools` |
| `preflight_failed` | kiểm tra trước khi claim không qua, không ghi gì | `claude_unavailable`, `preflight` (quyền đọc MCP/CLI) |
| `claimed_elsewhere`, `queue_full`, `baseline_red`, `setup_failed` | dừng trước khi làm | |

Mỗi vòng còn ghi các check bị trượt theo nhóm (`existing_test_changed`, `not_proven`,
`gates_red`, `no_new_test`, `repro_passes_unfixed`…), nên có thể biết check nào làm tốn
vòng nhiều nhất.

Lần chạy dry-run hoặc không có gì để chạy thì không ghi vào lịch sử.

### `factory-history`

```bash
.factory/bin/factory-history list --last 20   # mỗi lần chạy một dòng: kết quả, lý do, số vòng, chi phí
.factory/bin/factory-history show <run-id>    # run.json + danh sách file của lần chạy đó
.factory/bin/factory-history sync             # lấy kết quả từ GitHub -> history/outcomes.jsonl
.factory/bin/factory-history export           # copy lịch sử repo này vào hub
.factory/bin/factory-history hub              # các repo trong hub, lần export gần nhất
.factory/bin/factory-history stats            # báo cáo; --since 2026-11-01, --json, --hub
.factory/bin/factory-history prune            # dọn thư mục run cũ (runner tự gọi)
```

Khi `AUTO_EXPORT=true` (mặc định), runner tự chạy `sync` rồi `export` ở cuối mỗi lần chạy,
nên bạn không phải chạy tay. Nếu bước này lỗi (mất mạng, `gh` hết phiên) thì lần chạy vẫn
thành công, log ghi lại lỗi và lần sau sẽ đồng bộ bù.

`sync` đọc lại các PR factory đã mở và các root cause đã đăng. PR đã merge hoặc đóng quá
`SYNC_SETTLE_DAYS` ngày (mặc định 30) được giữ nguyên, không hỏi lại GitHub, để việc chạy tự
động sau mỗi lượt vẫn nhanh. Dữ liệu lấy về gồm:

- **PR:** đã merge chưa, bao lâu thì merge, có bị yêu cầu sửa không, bạn phải thêm bao nhiêu
  commit sau factory (dấu hiệu bạn phải làm lại), có PR revert nào trỏ tới nó không, và nội
  dung review (đã che bí mật).
- **Root cause:** đã được duyệt (có lần chạy sửa sau đó), bị trả (issue đóng hoặc chuyển
  `needs-info`), hay vẫn đang chờ, kèm comment của bạn sau khi root cause được đăng.

Đọc transcript của một lần chạy:

```bash
gzip -dc .factory/local/runs/<run-id>/implementer-1.stream.jsonl.gz \
  | jq -c 'select(.type == "assistant") | .message.content[]'
```

### Lưu giữ

Transcript chiếm phần lớn dung lượng. Sau `RUN_RETENTION_DAYS` ngày (mặc định 90), runner
xoá mọi thứ trong thư mục run cũ **trừ `run.json`**. `history/runs.jsonl`, `outcomes.jsonl`
và `decisions.md` nhỏ nên được giữ mãi. Muốn giữ transcript lâu hơn thì tăng
`RUN_RETENTION_DAYS` trong `.factory/local/config.conf`.

### `/factory-run review`: định kỳ xem lại

Khoảng mỗi tháng, hoặc sau 10–20 issue, mở Claude Code ở repo và gõ `/factory-run review`.
Claude sẽ:

1. Chạy `sync` và `stats`, đọc `decisions.md`, kiểm tra các thay đổi trước có hiệu quả không
   (so số liệu trước và sau ngày quyết định).
2. Tìm mẫu lặp lại, ưu tiên theo mức độ tốn công của bạn: PR bị revert → PR bạn phải sửa
   thêm → root cause bị trả → issue bị trả về → vòng lặp tốn kém → tool bị chặn → chi phí.
3. Mở 2–3 lần chạy tiêu biểu cho mỗi mẫu, đọc check và transcript để thấy agent sai ở đâu.
4. Đề xuất từng thay đổi kèm bằng chứng (run-id, số lần), kỳ vọng gì, đo bằng số nào. Thay
   đổi có thể là config, override prompt hoặc quyền trong `.factory/local/`, quyền đọc qua
   `factory-tools`, quy ước nên ghi vào `CLAUDE.md`, hoặc loại issue không nên gửi cho
   factory nữa. Nếu hub có repo khác, skill so repo này với chúng: vấn đề repo nào cũng gặp
   là của kit, được chuyển sang `/factory-run kit-review`.
5. Chỉ áp dụng những gì bạn duyệt, rồi ghi vào `decisions.md`, cả những đề xuất bạn từ chối,
   để lần sau không đề xuất lại nếu không có bằng chứng mới.

Skill không bao giờ sửa code của kit, và không tự áp dụng thay đổi.

### Hub: cải tiến kit từ nhiều project

Một mẫu lỗi chỉ thấy ở một repo thường do repo đó (test chậm, thiếu quy ước). Mẫu lặp lại ở
nhiều repo với cùng phiên bản kit thì do kit: prompt thiếu bước, check sai, giá trị mặc định
không hợp. Hub gom dữ liệu của mọi repo trên máy để phân biệt hai loại này.

```mermaid
flowchart LR
    HA["repo A/.factory/local<br/>history, config, prompts"] -->|"sau mỗi lần chạy"| R
    HB["repo B/.factory/local<br/>history, config, prompts"] -->|"sau mỗi lần chạy"| R
    subgraph HUB["~/.factory-hub"]
        R["repos/owner__repo/<br/>runs.jsonl, outcomes.jsonl,<br/>config.conf, overrides/*.diff, meta.json"]
        KD["kit-decisions.md"]
    end
    R --> ST["factory-history stats --hub<br/>theo repo, theo phiên bản kit,<br/>lỗi chung của nhiều repo"]
    ST --> KR["/factory-run kit-review<br/>đề xuất sửa kit kèm bằng chứng"]
    KR -->|"bạn duyệt"| BR["nhánh mới trong bản clone<br/>factory-template, chạy test, commit"]
    BR -->|"ghi quyết định"| KD
    BR --> PULL["mỗi repo cập nhật kit:<br/>git -C .factory pull"]
```

**Đọc sơ đồ này thế nào.** Mỗi repo vẫn giữ dữ liệu của mình trong `.factory/local/`. Sau mỗi
lần chạy, runner ghi đè bản copy của repo đó trong hub, nên hub luôn khớp với repo. Từ hub,
`stats --hub` cho ba góc nhìn:

- **Theo repo:** repo nào hay bị trả về, merge ít, phải sửa nhiều.
- **Theo phiên bản kit:** mỗi commit của kit tốt hơn hay tệ hơn bản trước. Các repo cập nhật
  kit vào lúc khác nhau, nên so theo phiên bản chứ không theo ngày.
- **Lỗi chung** (`shared_failures`): check trượt, lý do bị trả về, tool bị chặn xuất hiện ở
  từ hai repo trở lên.

`/factory-run kit-review` còn đọc `overrides/*.diff`: nếu hai repo cùng phải thêm một quy tắc vào
cùng một prompt, quy tắc đó nên nằm trong kit. Skill chỉ sửa kit khi bạn duyệt, trên một nhánh
mới trong bản clone `factory-template` (không sửa `.factory/` đã cài), chạy `tests/run.sh`,
commit, và chỉ push khi bạn yêu cầu. Quyết định được ghi vào `~/.factory-hub/kit-decisions.md`
kèm phiên bản kit, để lần review sau kiểm tra thay đổi có hiệu quả không.

| Hub chứa | Nội dung |
|---|---|
| `repos/<owner__repo>/runs.jsonl` | mọi lần chạy của repo, như `run.json`, thêm trường `repo` |
| `repos/<owner__repo>/outcomes.jsonl` | kết quả trên GitHub |
| `repos/<owner__repo>/config.conf` | các cấu hình repo đã đổi |
| `repos/<owner__repo>/overrides/` | prompt và quyền repo đã sửa, kèm `.diff` so với kit |
| `repos/<owner__repo>/meta.json` | phiên bản kit, đường dẫn repo, lần export gần nhất |
| `kit-decisions.md` | các thay đổi đã làm cho kit |

Hub không bao giờ chứa transcript hay code. Đặt `HUB_INCLUDE_TEXT=false` nếu chỉ muốn số liệu
và nhóm lý do, không có tiêu đề issue, comment review hay override. `FACTORY_HUB_DIR` đổi vị
trí hub, `AUTO_EXPORT=false` tắt việc tự động copy. Gỡ factory khỏi một repo không xoá dữ
liệu của repo đó trong hub.

---

## 14. Giới hạn và an toàn

- **Các lớp bảo vệ, từ mạnh tới yếu:** branch protection trên GitHub và credential chỉ đọc
  → kiểm tra tất định sau mỗi lần chạy → quyền `dontAsk` với allowlist (agent không có
  `git push`, `gh`, `curl`) → hook `guard.sh` theo vai trò. Hook chỉ là lớp phụ.
- Bộ lọc bí mật dựa trên mẫu. Với dữ liệu thực sự nhạy cảm, hãy dựa vào credential hẹp và
  repo private.
- Gates tự nhận diện script `typecheck`, `lint`, `test`, `build` trong `package.json`.
  Monorepo thì đặt `GATE_CMD_*`.
- **Công cụ quét cả repo.** Worktree nằm trong `.factory/local/worktrees/`. Nếu ở checkout
  chính bạn chạy công cụ quét toàn bộ thư mục mà không theo `.gitignore` (ví dụ `node --test`
  không tham số, jest mặc định, `tsconfig` không có `include`), hãy loại trừ `.factory`:
  `testPathIgnorePatterns: ["/.factory/"]` cho jest, `"exclude": [".factory"]` cho
  TypeScript, `ignores: [".factory/**"]` cho ESLint. Các lần chạy của factory không bị ảnh
  hưởng, vì chúng chạy trong worktree.
- Mỗi bug tốn ít nhất ba phiên Claude (điều tra, sửa, verify). Tất cả tính vào usage gói
  Claude của bạn.
- Script được viết theo bash 3.2 (bash mặc định của macOS), nhưng bộ test chạy trên bash 5
  (Linux). Nếu gặp lỗi cú pháp trên Mac, hãy báo lại.

## Cấu trúc thư mục

```
factory-template/            clone vào <repo>/.factory
  install.sh                 hỏi cách ignore, tạo local/, copy skill, tạo label
  defaults.conf              mặc định (đừng sửa; giá trị của bạn ở local/config.conf)
  .gitignore                 ignore local/
  bin/factory-feature        spec + plan -> issue feature có hash
  bin/factory-bug            báo cáo lỗi -> issue bug có hash
  bin/factory-run            runner: feature, bug điều tra, bug sửa
  bin/factory-batch          chạy nền nhiều issue (lần lượt/song song), status, wait, stop
  bin/factory-tools          quyền đọc MCP/CLI cho mọi phiên
  bin/factory-status         control room
  bin/factory-release        gỡ claim
  bin/factory-history        lịch sử, kết quả PR, thống kê, export vào hub, dọn log cũ
  bin/factory-labels         tạo label
  gates.sh                   verdict tất định cho Node/TS
  prove-test.sh              test phải fail khi bỏ phần sửa
  hooks/guard.sh             PreToolUse hook theo vai trò
  settings/*.json            quyền nền của các vai trò làm việc / verifier
  prompts/                   feature-implement, bug-investigate, bug-fix, revise,
                             verify-feature, verify-bug, pr-body-feature, pr-body-bug
  skills/factory-new/        SKILL.md (điều hướng) + feature.md, bug.md
  skills/factory-run/        SKILL.md (điều hướng) + run.md, status.md, setup.md,
                             review.md, kit-review.md
  lib/common.sh
  tests/run.sh               222 kịch bản end-to-end
  local/                     (tạo khi cài, không commit) dữ liệu trên máy của bạn
```

## Test

```bash
bash tests/run.sh
```

Dùng `gh` và `claude` giả lập, còn git, node, gates và worktree đều là thật. Bộ test phủ:
- **Feature:** chạy thành công, sửa test cũ, test yếu, verifier từ chối, chạm vùng cấm, diff
  quá to, issue bị sửa, người lạ tạo issue, hàng đợi đầy, hai lần chạy giành một issue,
  base đỏ, lỗi đăng nhập Claude.
- **Bug:** cả hai pha, duyệt bởi người không có quyền, guidance từ comment, chế độ `auto`,
  không tái hiện được, điều tra sửa code sản phẩm, test không tái hiện lỗi, hướng sửa chạm
  vùng cấm, sửa test bị khoá.
- **Quyền đọc và bảo mật:** quyền đọc cho mọi phiên, preflight lỗi, repo public, che bí mật.
- **Lịch sử:** `run.json` và các nhóm lý do, transcript nén, `runs.jsonl`, `sync` (merge,
  commit bạn thêm, yêu cầu sửa, revert, root cause duyệt hay bị trả), `stats`, `prune`.
- **Kiểm tra Claude trước khi claim:** Claude không khởi động được thì không claim gì; chạy
  được từ trong một phiên Claude (fake `claude` chặn phiên lồng như CLI thật).
- **Batch:** chạy nền khi khởi động từ một phiên Claude, `status` theo bước, lần lượt và song
  song, không thử lại issue bị từ chối, `stop` và `stop --now`, dừng khi base đỏ hoặc
  `MAX_REVIEW` đầy.
- **Hub:** tự export sau mỗi lần chạy, override kèm diff, chế độ chỉ số liệu, tắt
  `AUTO_EXPORT`, PR đã ổn định không bị hỏi lại, gộp hai repo và phát hiện lỗi chung.
- **Cài đặt:** ba cách ignore, chạy lại an toàn, không ghi vào `.git`, bản clone kit luôn
  sạch, chạy từ bất kỳ thư mục nào, nâng cấp từ 6 skill cũ lên 2, nhắc cập nhật skill,
  skill đúng định dạng Claude Code (frontmatter, độ dài, link một cấp), gỡ skill, override prompt, allowlist superpowers, hook
  theo vai trò.
