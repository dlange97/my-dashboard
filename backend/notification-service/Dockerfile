FROM php:8.3-fpm-alpine

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

RUN apk add --no-cache icu-dev libzip-dev openssl bash linux-headers rabbitmq-c rabbitmq-c-dev $PHPIZE_DEPS \
    && pecl install pcov xdebug \
    && docker-php-ext-enable pcov xdebug \
    && pecl install amqp \
    && docker-php-ext-enable amqp \
    && docker-php-ext-install intl pdo_mysql zip opcache \
    && apk del $PHPIZE_DEPS rabbitmq-c-dev

COPY notification-service/docker/php/opcache.ini /usr/local/etc/php/conf.d/opcache.ini
COPY notification-service/docker/php/xdebug.ini /usr/local/etc/php/conf.d/xdebug.ini

WORKDIR /app

COPY notification-service/composer.json notification-service/composer.lock* ./
COPY shared-bundle /shared-bundle
RUN composer install --no-interaction --no-progress --prefer-dist --optimize-autoloader --no-scripts

COPY notification-service/ .

RUN mkdir -p config/jwt var/cache var/log \
    && chown -R www-data:www-data var config/jwt

COPY notification-service/docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 9000

ENTRYPOINT ["/entrypoint.sh"]
CMD ["php-fpm"]
