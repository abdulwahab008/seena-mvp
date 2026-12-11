# Transport: how a bus seat is given

A student is given a seat from a start date, with no end date. The seat is checked for the whole
time the student would ride, not only on the first day:

- on the **start date**, which must have a vehicle assigned to the route (otherwise: "No vehicle
  is assigned to this route on that date");
- on **every later date on which the route gains a rider** (a student already booked to start
  then);
- on **every later date on which the route changes its vehicle** (a smaller bus taking over).

If any of those days would be over the vehicle's seats, the seat is refused. The message says
whether the route is full on the start date ("Route full: no seats left (40/40)") or from a later
date ("…the route is full from 01 Feb 2027 (40/40)…"). The student can be put on the waiting list
either way.

A day on which no vehicle is assigned yet (the current assignment ends and the next has not been
entered) is not judged; assign the vehicle first if the seat count matters for that period.

A rider who changes stop on the same route keeps their place: their own seat is not counted
against them.

The check is in `app.fn_transport_allocate` (migration
`20270117070000_audit_transport_seats_whole_period.sql`); the route row is locked while it runs,
so two clerks cannot both take the last seat.

Not checked here: assigning a smaller vehicle to a route that already has more riders than it
seats. The assignment is accepted; new riders are then refused from that date.
