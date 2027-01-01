# docker/nginx/prod/conf.d/upstream-active.inc — Phase 13-C
# Blue-green pointer. Swapped by ops/deploy.sh (13-C) via atomic temp file + mv.
# Note: actual filename is upstream-active.inc (included by fyp.conf).
server backend-blue:3000;
