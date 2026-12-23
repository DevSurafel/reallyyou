# Build from the repository root: docker build -f org/Dockerfile .
FROM python:3.13-slim
WORKDIR /srv
COPY python ./python
COPY org ./org
RUN pip install --no-cache-dir ./python ./org && useradd --uid 10001 org && mkdir /data && chown org /data
USER org
ENV ORG_DATA=/data ORG_POLICY=/etc/reallyyou/policy.yaml
VOLUME /data
EXPOSE 8090
CMD ["uvicorn", "--factory", "reallyyou_org.main:create_app", "--host", "0.0.0.0", "--port", "8090", "--no-access-log"]
