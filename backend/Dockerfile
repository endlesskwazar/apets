# Build the production binary.
FROM docker.io/library/golang:1.27-alpine AS build

WORKDIR /src
ENV CGO_ENABLED=0

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN go build -trimpath -ldflags="-s -w" -o /out/apets .

# Development: compose bind-mounts the source here and air rebuilds on change.
FROM docker.io/library/golang:1.27-alpine AS dev

WORKDIR /app
ENV CGO_ENABLED=0

RUN go install github.com/air-verse/air@v1.67.6

COPY go.mod go.sum ./
RUN go mod download

COPY . .
COPY dev-entrypoint.sh /usr/local/bin/dev-entrypoint.sh
RUN chmod +x /usr/local/bin/dev-entrypoint.sh

EXPOSE 8000

ENTRYPOINT ["/usr/local/bin/dev-entrypoint.sh"]
CMD ["air", "-c", ".air.toml"]

# Production runtime.
FROM docker.io/library/alpine:3.22 AS runtime

RUN adduser -D -u 10001 apets \
    && mkdir -p /app/storage \
    && chown -R apets:apets /app

WORKDIR /app

COPY --from=build /out/apets ./apets
COPY entrypoint.sh ./entrypoint.sh
RUN chmod +x ./entrypoint.sh && chown apets:apets ./apets ./entrypoint.sh

USER apets
EXPOSE 8000

ENTRYPOINT ["/app/entrypoint.sh"]
