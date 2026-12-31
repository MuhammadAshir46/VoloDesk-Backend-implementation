# docker/nginx/prod/conf.d/upstream-active.conf â€” Phase 13-B
# Blue-green pointer. Swapped by ops/deploy.sh (13-C) via sed/rewrite.
# Gitignored per 13-A .gitignore (docker/nginx/prod/conf.d/upstream-active.conf).
server backend-blue:3000;
