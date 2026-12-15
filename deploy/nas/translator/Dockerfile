FROM python:3.11-slim-bookworm@sha256:ef56ae98435cc40d8a27020b0b32a9941515acd5840f0fba34858bb34dd362d1 AS dependencies
ENV XDG_DATA_HOME=/opt/argos-data XDG_CACHE_HOME=/tmp/cache XDG_CONFIG_HOME=/tmp/config \
    PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    ARGOS_DEVICE_TYPE=cpu ARGOS_COMPUTE_TYPE=int8 ARGOS_CHUNK_TYPE=STANZA \
    ARGOS_INTRA_THREADS=1 ARGOS_INTER_THREADS=1 ARGOS_BEAM_SIZE=2 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu 'torch==2.15.0+cpu' \
    && pip install --no-cache-dir 'argostranslate==1.11.0' 'ctranslate2==4.9.3'
# The model host can reject requests from a NAS build container. Copy pinned input instead.
FROM dependencies AS models
COPY install_models.py /tmp/install_models.py
COPY models/*.argosmodel /tmp/models/
RUN python /tmp/install_models.py /tmp/models

FROM dependencies AS runtime
COPY --from=models /opt/argos-data/argos-translate/packages /opt/argos-data/argos-translate/packages
WORKDIR /srv
COPY server.py .
USER 65534:65534
CMD ["python", "server.py"]
