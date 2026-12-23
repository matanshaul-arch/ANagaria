FROM nginx:1.27-alpine
COPY . /usr/share/nginx/html
COPY deploy/default.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/40-env-js.sh /docker-entrypoint.d/40-env-js.sh
RUN chmod +x /docker-entrypoint.d/40-env-js.sh && rm -rf /usr/share/nginx/html/deploy /usr/share/nginx/html/tests /usr/share/nginx/html/Dockerfile
ENV PORT=8080
