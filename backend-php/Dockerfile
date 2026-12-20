# ============ Stage 1: install PHP libraries with Composer ============
FROM composer:2 AS vendor
WORKDIR /app
COPY composer.json composer.lock* ./
# --no-dev: no test tools in the production image; --classmap-authoritative: fastest autoloading
RUN composer install --no-dev --no-interaction --no-progress --prefer-dist --no-scripts --no-autoloader
COPY src src
RUN composer dump-autoload --no-dev --classmap-authoritative

# ============ Stage 2: the real image = PHP 8.3 + Apache web server ============
FROM php:8.3-apache

# Apache serves public/ and sends every request that is not a real file to index.php
ENV APACHE_DOCUMENT_ROOT=/var/www/app/public
RUN a2enmod rewrite headers \
 && sed -ri 's!/var/www/html!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/sites-available/*.conf \
 && printf '<Directory ${APACHE_DOCUMENT_ROOT}>\n  AllowOverride None\n  Require all granted\n  RewriteEngine On\n  RewriteCond %%{REQUEST_FILENAME} !-f\n  RewriteRule ^ index.php [L]\n</Directory>\nServerTokens Prod\nServerSignature Off\n' > /etc/apache2/conf-available/certihr.conf \
 && a2enconf certihr \
 && mv "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini" \
 && echo "expose_php = Off" > "$PHP_INI_DIR/conf.d/certihr.ini"

WORKDIR /var/www/app
COPY --from=vendor /app/vendor vendor
COPY src src
COPY public public
COPY seed seed
# The SQLite database lives in /var/www/app/data (a Docker volume), owned by the web server user
RUN mkdir -p data && chown -R www-data:www-data data

EXPOSE 80
HEALTHCHECK --interval=20s --timeout=5s --retries=5 \
  CMD php -r "exit(@file_get_contents('http://localhost/api/health') === false ? 1 : 0);"
