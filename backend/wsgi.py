"""WSGI entry point: `gunicorn wsgi:app` or `flask --app wsgi run`."""

import logging

from dotenv import load_dotenv

load_dotenv()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

from geoattend import create_app  # noqa: E402

app = create_app()
