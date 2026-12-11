[out:json][timeout:300];
(
  rel["ref:FR:SIREN"="246700488"](48.3,7.5,48.8,8.0);
  rel["boundary"="administrative"]["admin_level"="6"]["ref:INSEE"~"^(67|68)$"](47.3,6.8,49.2,8.3);
  rel["boundary"="administrative"]["admin_level"="4"]["ref:INSEE"="44"](47.3,3.3,50.2,8.3);
);
out geom;
