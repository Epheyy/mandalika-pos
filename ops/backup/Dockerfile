# The image of the daily backup job (ops/backup/run.sh). Built from the folder that context.sh makes.
# The PostgreSQL programs are those of the pinned image that the PostgreSQL gate uses; its pg_dump reads servers up to
# version 18.
FROM mirror.gcr.io/library/postgres@sha256:7e32e9833a6fb1c92c32552794cb6ed569d51b445a54907d35fc112ef39684db

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# age, pinned by version and checksum.
RUN cd /tmp \
  && python3 -c "import urllib.request; urllib.request.urlretrieve('https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-linux-amd64.tar.gz', 'age.tar.gz')" \
  && echo "63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd  age.tar.gz" | sha256sum -c - \
  && tar -xzf age.tar.gz \
  && install -m 0755 age/age age/age-keygen /usr/local/bin/ \
  && rm -rf age age.tar.gz

COPY ops /app/ops
COPY scripts /app/scripts
# The files may come from a Windows machine, without the usual rights.
RUN chmod -R a+rX /app

USER postgres
ENTRYPOINT ["bash", "/app/ops/backup/run.sh"]
