#!/bin/sh
set -eu
# Values are embedded in JavaScript and JSON; accept only URL/identifier characters.
issuer=${MODULO_OIDC_ISSUER:-http://localhost:8180}
client=${MODULO_OIDC_CLIENT_ID:-modulo-frontend}
audience=${MODULO_OIDC_AUDIENCE:-modulo-api}
logout=${MODULO_OIDC_LOGOUT_URL:-}
url() { # NAME VALUE
  case "$2" in
    *[!A-Za-z0-9.:/_~?=%-]*) echo "Invalid $1" >&2; exit 1 ;;
    http://?*|https://?*) ;;
    *) echo "Invalid $1" >&2; exit 1 ;;
  esac
}
name() { # NAME VALUE
  case "$2" in *[!A-Za-z0-9._-]*|'') echo "Invalid $1" >&2; exit 1 ;; esac
}
url MODULO_OIDC_ISSUER "$issuer"
name MODULO_OIDC_CLIENT_ID "$client"
name MODULO_OIDC_AUDIENCE "$audience"
[ -z "$logout" ] || url MODULO_OIDC_LOGOUT_URL "$logout"
config=$(printf '{"oidcIssuer":"%s","oidcClientId":"%s","oidcAudience":"%s","oidcLogoutUrl":"%s"}' "$issuer" "$client" "$audience" "$logout")
printf 'window.__MODULO_CONFIG__ = %s;\n' "$config" > /usr/share/nginx/html/runtime-config.js
printf '%s\n' "$config" > /usr/share/nginx/html/runtime-config.json
# The provider's origin joins the CSP (connect-src, frame-src, form-action) in nginx.conf.
origin=$(printf '%s' "$issuer" | sed -E 's#^(https?://[^/]+).*#\1#')
printf 'set $modulo_oidc_origin "%s";\n' "$origin" > /etc/nginx/conf.d/modulo-oidc-origin.inc
