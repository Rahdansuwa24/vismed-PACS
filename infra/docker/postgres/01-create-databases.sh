#!/bin/sh
(
set -eu

psql -X --username "$POSTGRES_USER" --dbname postgres --set ON_ERROR_STOP=1 <<'SQL'
\getenv orthanc_password ORTHANC_DB_PASSWORD
\getenv app_password VISMED_APP_DB_PASSWORD
CREATE ROLE orthanc_user LOGIN PASSWORD :'orthanc_password';
CREATE ROLE vismed_app_user LOGIN PASSWORD :'app_password';
CREATE DATABASE vismed_orthanc OWNER orthanc_user;
CREATE DATABASE vismed_app OWNER vismed_app_user;
REVOKE CONNECT, TEMPORARY ON DATABASE vismed_orthanc, vismed_app FROM PUBLIC;
SQL
)
