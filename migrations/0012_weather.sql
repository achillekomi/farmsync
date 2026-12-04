-- Weather alerts by farm (src/weather.js, shared/weather.js).
-- The farm's position (GPS, decimal degrees), set by the owner in the farm settings.
ALTER TABLE farms ADD COLUMN latitude REAL;
ALTER TABLE farms ADD COLUMN longitude REAL;

-- The forecast of each day at the farm's position, written every evening by the server
-- (Open-Meteo) and sent to every phone of the farm. One row per farm and day
-- (id = <farm id>-<YYYY-MM-DD>), updated as the forecast changes.
CREATE TABLE weather_forecasts (
  id            TEXT PRIMARY KEY,
  farm_id       TEXT NOT NULL,
  date          TEXT NOT NULL,
  rain_mm       REAL,
  rain_chance   REAL,
  wind_kmh      REAL,
  gust_kmh      REAL,
  temp_max_c    REAL,
  temp_min_c    REAL,
  weather_code  INTEGER,
  created_by    TEXT,
  created_at    INTEGER NOT NULL,
  updated_by    TEXT,
  updated_at    INTEGER NOT NULL,
  deleted       INTEGER NOT NULL DEFAULT 0,
  seq           INTEGER NOT NULL
);
CREATE INDEX idx_weather_forecasts_seq ON weather_forecasts (seq);
CREATE INDEX idx_weather_forecasts_farm_seq ON weather_forecasts (farm_id, seq);
