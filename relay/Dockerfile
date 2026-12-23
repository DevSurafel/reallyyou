FROM python:3.13-slim
WORKDIR /srv
COPY pyproject.toml ./
COPY relay ./relay
RUN pip install --no-cache-dir . && useradd --uid 10001 relay && mkdir /data && chown relay /data
USER relay
ENV RELAY_DATABASE=/data/relay.db
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8080/healthz', timeout=3)"
# One worker: rate limits and long-polling live in memory. No access log: it would record IP addresses.
CMD ["uvicorn", "--factory", "relay.app:create_app", "--host", "0.0.0.0", "--port", "8080", "--no-access-log", "--no-server-header"]
