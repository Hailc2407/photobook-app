#!/bin/bash
# Đăng một cuốn photobook (thư mục do nút "Chia sẻ" tạo ra) lên GitHub Pages, rồi trả về link.
#   - chọn repo có sẵn, hoặc tạo repo công khai mới
#   - repo trống hoặc repo đã chứa sách: đặt ở trang gốc; repo đang có thứ khác: đặt trong một thư mục con, không đụng phần còn lại
#   - không bao giờ ép đẩy (force), không đổi repo riêng tư thành công khai, không gửi khoá lên GitHub
# Cần: git, gh (đã đăng nhập bằng `gh auth login`). Chạy trên macOS.
set -u
export LC_ALL=en_US.UTF-8
export PATH="/opt/homebrew/bin:/usr/local/bin:${PATH}"
MARK='photobook-studio-book'
NEW='＋ Tạo repo mới'
BASE="${SACH_REMOTE:-https://github.com}"          # đổi được để chạy thử với kho giả trên máy

say()  { printf '\n%s\n' "$*"; }
die()  { say "✗ $*"; osascript -e 'on run a' -e 'display dialog (item 1 of a) with title "Đăng sách" buttons {"Đóng"} default button 1 with icon caution' -e 'end run' "$*" >/dev/null 2>&1; exit 1; }
stop() { say "Đã dừng. Chưa có gì được đưa lên."; exit 0; }
# các hộp thoại; người dùng bấm Huỷ thì dừng
pick_folder() { osascript -e 'POSIX path of (choose folder with prompt "Chọn thư mục sách (có tên kết thúc bằng -web)")' 2>/dev/null; }
pick_list()   { osascript -e 'on run a' -e 'set r to choose from list a with title "Đăng sách" with prompt "Đặt cuốn sách vào repo nào?" OK button name "Chọn" cancel button name "Huỷ"' -e 'if r is false then error number -128' -e 'return item 1 of r' -e 'end run' "$@" 2>/dev/null; }
ask()         { osascript -e 'on run a' -e 'text returned of (display dialog (item 1 of a) with title "Đăng sách" default answer (item 2 of a) buttons {"Huỷ", "Tiếp"} default button 2 cancel button 1)' -e 'end run' "$1" "$2" 2>/dev/null; }
confirm()     { osascript -e 'on run a' -e 'display dialog (item 1 of a) with title "Đăng sách" buttons {"Huỷ", "Đăng lên"} default button 2 cancel button 1' -e 'end run' "$1" >/dev/null 2>&1; }

command -v git >/dev/null || die "Máy chưa có git. Mở Terminal, chạy: xcode-select --install"
command -v gh  >/dev/null || die "Máy chưa có GitHub CLI. Cài tại https://cli.github.com rồi chạy: gh auth login"
ME=$(gh api user --jq .login 2>/dev/null) || die "Chưa đăng nhập GitHub. Mở Terminal, chạy: gh auth login"
MYID=$(gh api user --jq .id) || die "Không đọc được tài khoản GitHub."

gh() { env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE gh "$@"; }        # gh không được đụng tới kho git tạm bên dưới

# ───── 1. thư mục sách ─────
DIR="${SACH_DIR:-${1:-}}"
[ -n "${DIR}" ] || DIR=$(pick_folder) || stop
DIR="${DIR%/}"
[ -f "${DIR}/index.html" ] && grep -q "content=\"${MARK}\"" "${DIR}/index.html" && [ -f "${DIR}/book/start.bin" ] || die "Thư mục này không phải sách do nút Chia sẻ tạo ra."
if grep -q 'data-locked="yes"' "${DIR}/index.html"; then LOCKED=1; KIND="đã mã hoá"; elif grep -q 'data-locked="no"' "${DIR}/index.html"; then LOCKED=0; KIND="KHÔNG KHOÁ (ai cũng xem và tải được ảnh)"; else die "Không rõ cuốn sách này có khoá hay không. Hãy xuất lại."; fi
# chỉ những tệp của sách: mọi thứ lạ (ảnh chưa mã hoá, tệp ghi khoá...) đều làm lệnh dừng lại
ODD=$(cd "${DIR}" && find . -type f -o -type l | grep -vE '^\./(index\.html|\.nojekyll|app/viewer\.(js|css)|paper/[a-z0-9-]+\.webp|book/([0-9a-f]{32}|start)\.bin|\.git/.*|(.*/)?\.DS_Store)$' | head -5)
[ -z "${ODD}" ] || die "Trong thư mục sách có tệp lạ, hãy bỏ ra ngoài rồi chạy lại: ${ODD}"
BIG=$(find "${DIR}/book" -type f -size +99M | head -1)
[ -z "${BIG}" ] || die "Có một ảnh lớn hơn 99 MB, GitHub không nhận. Hãy xuất lại với chất lượng Nét."
SIZE=$(du -sm "${DIR}" | cut -f1)
[ "${SIZE}" -lt 950 ] || die "Cuốn sách nặng ${SIZE} MB, vượt mức 1 GB của GitHub Pages. Hãy xuất lại với chất lượng Nét."

# ───── 2. repo ─────
REPO="${SACH_REPO:-}"
if [ -z "${REPO}" ]; then
  LIST=()
  while IFS= read -r l; do [ -n "$l" ] && LIST+=("$l"); done < <(gh repo list "${ME}" --visibility public --source --no-archived --limit 200 --json name --jq '.[].name')
  REPO=$(pick_list "${NEW}" ${LIST[@]+"${LIST[@]}"}) || stop
  if [ "${REPO}" = "${NEW}" ]; then REPO=$(ask "Tên repo mới. Ai cũng thấy tên này, nên đặt chung chung." "photo") || stop; CREATE=1; fi
fi
CREATE="${CREATE:-${SACH_CREATE:-0}}"
[[ "${REPO}" =~ ^[A-Za-z0-9._-]{1,100}$ ]] || die "Tên repo chỉ dùng chữ không dấu, số, dấu gạch ngang."
FULL="${ME}/${REPO}"

TMP=$(mktemp -d) || die "Không tạo được thư mục tạm."
trap 'rm -rf "${TMP}"' EXIT
export GIT_DIR="${TMP}/git" GIT_TERMINAL_PROMPT=0
G() { git -c credential.helper= -c 'credential.helper=!gh auth git-credential' -c http.postBuffer=524288000 -c core.autocrlf=false "$@"; }
git init -q --bare "${GIT_DIR}" && git config core.bare false
git config user.name "${ME}"; git config user.email "${MYID}+${ME}@users.noreply.github.com"
git remote add origin "${BASE}/${FULL}.git"
export GIT_WORK_TREE="${DIR}"

BRANCH=main; SUB=""; PARENT=""; PAGES=0
VIS=$(gh api "repos/${FULL}" --jq .visibility 2>/dev/null) || VIS=""
if [ "${CREATE}" = 1 ]; then
  [ -z "${VIS}" ] || die "Repo ${REPO} đã có rồi. Chạy lại và chọn nó trong danh sách, hoặc đặt tên khác."
else
  [ -n "${VIS}" ] || die "Không thấy repo ${FULL}."
  [ "${VIS}" = public ] || die "Repo ${REPO} đang để riêng tư. GitHub Pages miễn phí chỉ chạy với repo công khai, và lệnh này không tự đổi chế độ của repo."
  BRANCH=$(gh api "repos/${FULL}" --jq .default_branch)
  if gh api "repos/${FULL}/pages" >/dev/null 2>&1; then
    PAGES=1
    [ "$(gh api "repos/${FULL}/pages" --jq '.build_type // "legacy"')" = legacy ] || die "Repo ${REPO} đang tự dựng trang bằng GitHub Actions nên không đặt sách vào được. Hãy chọn repo khác."
    [ "$(gh api "repos/${FULL}/pages" --jq '.source.path')" = / ] || die "Trang của repo ${REPO} lấy từ một thư mục con nên không đặt sách vào được. Hãy chọn repo khác."
    BRANCH=$(gh api "repos/${FULL}/pages" --jq '.source.branch')
  fi
  if [ -n "$(G ls-remote origin "refs/heads/${BRANCH}" 2>/dev/null)" ]; then
    say "Đang xem repo ${REPO}…"
    G fetch -q --depth 1 --filter=blob:none origin "+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}" || die "Không tải được repo ${REPO}."
    PARENT=$(git rev-parse "refs/remotes/origin/${BRANCH}")
    is_book() { git cat-file -e "${PARENT}:${1}book/start.bin" 2>/dev/null && G show "${PARENT}:${1}index.html" 2>/dev/null | grep -q "content=\"${MARK}\""; }
    if [ -n "$(git ls-tree --name-only "${PARENT}")" ] && ! is_book ""; then
      SUB="${SACH_SUB:-}"
      [ -n "${SUB}" ] || SUB=$(ask "Repo ${REPO} đang có thứ khác. Cuốn sách sẽ nằm trong một thư mục con, phần còn lại giữ nguyên. Tên thư mục con:" "$(basename "${DIR}" | sed 's/-web$//')") || stop
      [[ "${SUB}" =~ ^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$ ]] || die "Tên thư mục con chỉ dùng chữ không dấu, số, dấu gạch ngang."
      if [ -n "$(git ls-tree --name-only "${PARENT}" "${SUB}")" ] && ! is_book "${SUB}/"; then die "Thư mục ${SUB} trong repo ${REPO} đang chứa thứ khác. Hãy chọn tên khác."; fi
    fi
  fi
fi

# ───── 3. hỏi lại trước khi đưa lên ─────
if [ "${CREATE}" = 1 ]; then WHAT="Tạo repo CÔNG KHAI mới ${FULL}"; elif [ -n "${SUB}" ]; then WHAT="Đặt vào thư mục ${SUB} của repo ${FULL}"; elif [ -n "${PARENT}" ]; then WHAT="Thay cuốn sách đang có ở repo ${FULL}"; else WHAT="Đặt vào repo ${FULL}"; fi
MSG="${WHAT} và đưa lên ${SIZE} MB, ${KIND}?"
[ "${PAGES}" = 1 ] || MSG="${MSG} GitHub Pages sẽ được bật cho repo này."
say "${MSG}"
[ "${SACH_YES:-0}" = 1 ] || confirm "${MSG}" || stop

# ───── 4. đưa lên ─────
if [ "${CREATE}" = 1 ]; then gh repo create "${FULL}" --public --disable-wiki --disable-issues >/dev/null || die "Không tạo được repo ${REPO}."; fi
say "Đang đưa lên, sách lớn có thể mất vài phút…"
cd "${DIR}" || die "Không vào được thư mục sách."
OURS=(index.html app paper book)
if [ -n "${SUB}" ]; then
  GIT_INDEX_FILE="${TMP}/book" G add -A -f -- "${OURS[@]}" ':(exclude,glob)**/.DS_Store' || die "Không đọc được thư mục sách."
  T=$(GIT_INDEX_FILE="${TMP}/book" git write-tree) || die "Không gom được sách."
  git read-tree "${PARENT}" || die "Không đọc được repo."
  git rm -r -q -f --cached --ignore-unmatch -- "${SUB}" >/dev/null
  git read-tree --prefix="${SUB}/" "${T}" || die "Không đặt được sách vào thư mục con."
else
  [ -z "${PARENT}" ] || git read-tree "${PARENT}"
  git rm -r -q -f --cached --ignore-unmatch -- "${OURS[@]}" >/dev/null 2>&1
  G add -A -f -- "${OURS[@]}" ':(exclude,glob)**/.DS_Store' || die "Không đọc được thư mục sách."
  git update-index --add --cacheinfo "100644,$(git hash-object -w --stdin </dev/null),.nojekyll"
fi
TREE=$(git write-tree --missing-ok) || die "Không gom được sách."
if [ -n "${PARENT}" ] && [ "${TREE}" = "$(git rev-parse "${PARENT}^{tree}")" ]; then say "Cuốn sách trên mạng đã là bản mới nhất."
else
  C=$(git commit-tree "${TREE}" ${PARENT:+-p "${PARENT}"} -m "Cập nhật sách") || die "Không ghi được."
  G push -q origin "${C}:refs/heads/${BRANCH}" || die "Không đưa lên được. Nếu vừa có ai sửa repo này thì chạy lại lệnh."
fi

# ───── 5. bật trang, chờ lên, trả link ─────
[ "${PAGES}" = 1 ] || gh api -X POST "repos/${FULL}/pages" -f "source[branch]=${BRANCH}" -f 'source[path]=/' >/dev/null 2>&1 || die "Đã đưa sách lên nhưng chưa bật được GitHub Pages. Vào Settings › Pages của repo ${REPO}, chọn nhánh ${BRANCH}."
URL=$(gh api "repos/${FULL}/pages" --jq .html_url 2>/dev/null); URL="${URL%/}/${SUB:+${SUB}/}"
[[ "${URL}" = http* ]] || URL="https://$(printf %s "${ME}" | tr 'A-Z' 'a-z').github.io/${REPO}/${SUB:+${SUB}/}"
say "Đang chờ GitHub mở trang…"
WANT=$(shasum < "${DIR}/book/start.bin"); UP=0
for _ in $(seq 1 "${SACH_TRIES:-60}"); do
  [ "$(curl -fsL "${URL}book/start.bin?${RANDOM}" 2>/dev/null | shasum)" = "${WANT}" ] && { UP=1; break; }
  sleep 5
done
[ "${UP}" = 1 ] || say "Trang chưa lên kịp, thường thêm vài phút nữa là có."

KEY=""
if [ "${LOCKED}" = 1 ]; then
  KEY=$(pbpaste 2>/dev/null | grep -oE '(^|[#?&]k=)[A-Za-z0-9_-]{43}$' | head -1 | grep -oE '[A-Za-z0-9_-]{43}$')
  if [ -z "${KEY}" ] && [ "${SACH_YES:-0}" != 1 ]; then KEY=$(ask "Xong rồi. Dán khoá vào đây để ghép thành link gửi đi (trong Photobook Studio: Chia sẻ › Chép khoá). Khoá chỉ dùng trên máy này." "" | grep -oE '[A-Za-z0-9_-]{43}$'); fi
fi
LINK="${URL}${KEY:+#k=${KEY}}"
printf %s "${LINK}" | pbcopy 2>/dev/null
say "✓ Link của cuốn sách (đã chép sẵn):"; echo "${LINK}"
[ -n "${KEY}" ] || [ "${LOCKED}" = 0 ] || say "Link này chưa có khoá, người mở sẽ được hỏi khoá."
if [ "${SACH_YES:-0}" != 1 ]; then
  osascript -e 'on run a' -e 'set r to display dialog "Link đã chép sẵn, chỉ việc dán gửi đi:" & return & return & (item 1 of a) with title "Đăng sách" buttons {"Đóng", "Mở xem thử"} default button 2' -e 'if button returned of r is "Mở xem thử" then open location (item 1 of a)' -e 'end run' "${LINK}" >/dev/null 2>&1
fi
