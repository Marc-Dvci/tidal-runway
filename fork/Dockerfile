FROM debian:bookworm-slim
ARG SURFPOOL_VERSION=1.8.0
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && curl --fail --silent --show-error --location \
     "https://github.com/solana-foundation/surfpool/releases/download/v${SURFPOOL_VERSION}/surfpool-linux-x64.tar.gz" \
     --output /tmp/surfpool.tar.gz \
  && tar -xzf /tmp/surfpool.tar.gz -C /usr/local/bin surfpool \
  && rm -f /tmp/surfpool.tar.gz \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /fork
ENTRYPOINT ["surfpool", "start", "--network", "mainnet", "--host", "0.0.0.0", "--port", "18899", "--ws-port", "18900", "--tpu-quic-port", "0", "--slot-time", "650", "--no-tui", "--no-studio", "--no-deploy", "--airdrop-amount", "0", "--disable-instruction-profiling"]
