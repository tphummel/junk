FROM caddy:2.10-alpine

COPY Caddyfile /etc/caddy/Caddyfile
COPY app /srv/app
# Sample content; mount your own over /srv/upload.
COPY upload /srv/upload

# Port 8000 needs no privileges; give Caddy a home it can write to.
RUN adduser -D -u 1000 appuser && mkdir -p /config /data && chown -R appuser:appuser /config /data
USER appuser

ENV XDG_CONFIG_HOME=/config \
    XDG_DATA_HOME=/data

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
    CMD ["wget", "-q", "-O", "/dev/null", "http://localhost:8000/health"]
