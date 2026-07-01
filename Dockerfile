FROM php:8.3-cli

# pdo_pgsql for talking to PostGIS; gdal-bin (ogr2ogr) + unzip/curl for the data import.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libpq-dev gdal-bin unzip curl ca-certificates postgresql-client \
    && docker-php-ext-install pdo pdo_pgsql \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . /app

EXPOSE 8080

# public/index.php doubles as the built-in server's router script.
CMD ["php", "-S", "0.0.0.0:8080", "-t", "public", "public/index.php"]
