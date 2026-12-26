#!/bin/sh
# Puts the website (site/) where nginx serves it, with the company's details
# filled in from deploy/site-details.txt.
#
#   sudo deploy/publish-site.sh /var/www/legacrypt
#   deploy/publish-site.sh --check            # only says whether it could
#
# It refuses, and changes nothing, while a detail is blank or a page asks for
# one that is not there: a privacy policy with no company name must never be
# public. So never copy site/ by hand.
set -eu
umask 022
[ $# -eq 1 ] || { echo "Usage: $0 <folder nginx serves> | --check" >&2; exit 2; }
target="$1"
here="$(cd "$(dirname "$0")" && pwd)"
site="$here/../site"
details="${SITE_DETAILS:-$here/site-details.txt}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp -R "$site" "$work/site"
: > "$work/fill.sed"
blank=""

# Safe inside HTML, then safe on the right of sed's s|||.
escaped() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' -e 's/[\\|&]/\\&/g'
}
fill() { printf 's|\\[\\[%s\\]\\]|%s|g\n' "$1" "$(escaped "$2")" >> "$work/fill.sed"; }

while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in '' | '#'*) continue ;; esac
  key="${line%%=*}"
  value="$(printf '%s' "${line#*=}" | tr -d '\r' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  if [ -z "$value" ]; then
    blank="$blank $key"
    continue
  fi
  fill "$key" "$value"
  # For the link that dials it.
  if [ "$key" = CONTACT_PHONE ]; then fill CONTACT_PHONE_DIGITS "$(printf '%s' "$value" | tr -cd '+0-9')"; fi
done < "$details"

if [ -n "$blank" ]; then
  echo "NOT PUBLISHED. These lines are blank in $details:" >&2
  for key in $blank; do echo "  $key" >&2; done
  exit 1
fi

find "$work/site" -name '*.html' | while IFS= read -r page; do
  sed -f "$work/fill.sed" "$page" > "$page.new"
  mv "$page.new" "$page"
done
if grep -rn '\[\[' "$work/site" --include='*.html' >&2; then
  echo "NOT PUBLISHED. The pages above ask for a detail that $details does not have." >&2
  exit 1
fi

if [ "$target" = --check ]; then
  echo "Every detail is filled in. The website can be published."
  exit 0
fi
mkdir -p "$target"
cp -R "$work/site/." "$target/"
echo "Published the website to $target."
