"""Distinct, selectable options for address-based bus and Citi Bike trips."""
import buses
import citibike


def bus_signature(route):
    return tuple((leg['line'], leg['stops'][0]['id'], leg['stops'][-1]['id']) for leg in route['legs'])


def walk_seconds(route):
    return route['origin_walk_sec'] + route['destination_walk_sec']


def bus_options(db, start, end, now):
    fastest = buses.plan(db, start, end, False, now)
    if not fastest:
        return []
    result = []
    seen = set()
    def add(route, key, label, es):
        if route and bus_signature(route) not in seen:
            seen.add(bus_signature(route))
            result.append(dict(route, id=key, label=label, label_es=es))
    add(fastest, 'fastest', 'Fastest scheduled route', 'Ruta programada más rápida')
    if len(fastest['legs']) > 1:
        alternative = buses.plan(db, start, end, False, now, max_rides=min(3, len(fastest['legs']) - 1))
        add(alternative, 'fewer-transfers', 'Fewer transfers', 'Menos transbordos')
    closest = buses.plan(db, start, end, False, now, nearest_limit=3)
    if closest and walk_seconds(closest) < walk_seconds(fastest):
        add(closest, 'less-walking', 'Less walking to/from stops', 'Menos caminata a las paradas')
    else:
        add(closest, 'nearby-stops', 'Nearby-stop alternative', 'Alternativa de paradas cercanas')
    return result


def bike_options(start, end):
    docks = citibike.get_docks()
    def candidates(place, need):
        return sorted((d for d in docks if d[need] > 0 and citibike._miles(place, d) <= citibike.MAX_WALK_TO_DOCK_MILES), key=lambda d: citibike._miles(place, d))[:4]
    pickups, returns = candidates(start, 'bikes'), candidates(end, 'spaces')
    if not pickups:
        return {'available': False, 'reason': 'No Citi Bike with a free bike near the start', 'options': []}
    if not returns:
        return {'available': False, 'reason': 'No Citi Bike dock with space near the destination', 'options': []}
    pairs = [(a,b) for a in pickups for b in returns if a['id'] != b['id']]
    if not pairs:
        return {'available': False, 'reason': 'Too close for a bike ride', 'options': []}
    def walk(pair):
        return citibike._miles(start,pair[0]) + citibike._miles(pair[1],end)
    def eta(pair):
        return walk(pair)*20 + citibike._miles(*pair)*citibike.BIKE_MIN_PER_MILE
    nearest = min(pairs, key=walk)
    shortlist = [nearest]
    for pair in sorted(pairs, key=eta):
        if pair not in shortlist:
            shortlist.append(pair)
        if len(shortlist) >= 3:
            break
    rides = [citibike.ride_between(a,b,start,end) for a,b in shortlist]
    rides.sort(key=lambda ride: ride['total_eta_min'])
    nearest_id = (nearest[0]['id'],nearest[1]['id'])
    options = []
    for i, ride in enumerate(rides):
        pair_id = (ride['pickup']['id'],ride['dropoff']['id'])
        label, es = ('Fastest estimated ride','Viaje estimado más rápido') if i == 0 else ('Closest available docks','Estaciones disponibles más cercanas') if pair_id == nearest_id else ('Alternative docks','Estaciones alternativas')
        options.append(dict(ride,id=f'{pair_id[0]}:{pair_id[1]}',label=label,label_es=es))
    return dict(options[0], options=options)
