"""Public home page and privacy policy (linked from the Google consent screen).

Plain HTML on purpose: the app's Content-Security-Policy blocks styles and scripts.
"""

CONTACT_EMAIL = "khushigoyal835@gmail.com"

_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
</head>
<body>
{body}
</body>
</html>
"""

HOME_HTML = _PAGE.format(
    title="GeoAttend",
    body=f"""<h1>GeoAttend</h1>
<p>GeoAttend is an Android app for marking office attendance. Employees sign in with
their Google account and tap <strong>Mark In</strong> when they arrive. The app then
checks that the phone is at the office and records the result. They tap
<strong>Mark Out</strong> when they leave.</p>
<p>GeoAttend uses Google sign-in only to confirm who is marking attendance. Location is
read only when the employee taps one of these buttons, never in the background.</p>
<p><a href="/privacy">Privacy policy</a></p>
<p>Contact: <a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a></p>""",
)

PRIVACY_HTML = _PAGE.format(
    title="GeoAttend privacy policy",
    body=f"""<h1>GeoAttend privacy policy</h1>
<p>Last updated: 25 December 2026</p>

<h2>What we collect</h2>
<ul>
<li><strong>From your Google account, when you sign in:</strong> your name, email address
and Google account ID. We never see your Google password, and we do not access your
Gmail, contacts, files or other Google data.</li>
<li><strong>When you tap Mark In or Mark Out:</strong> your phone's location, its accuracy,
whether the phone reports the location as simulated, the date and time, your distance
from the office, and the result. Unsuccessful attempts are recorded too.</li>
</ul>
<p>Your location is not read at any other time and is never tracked in the background.</p>

<h2>How we use it</h2>
<p>We use this information only to identify you, check that you are at the office, and
keep attendance records. We do not sell it or use it for advertising.</p>

<h2>Who can see it</h2>
<p>You can see your own recent attempts in the app. The people who administer GeoAttend
can see all attendance records. The information is processed by the services GeoAttend
runs on: Google (sign-in, and Google Maps when an administrator opens a location on the
map), Render (application hosting) and Supabase (database). Like most web hosts, the server also handles technical details such as your IP address.</p>

<h2>Storage and security</h2>
<p>Information is sent over encrypted (HTTPS) connections. Your sign-in session is kept
in your phone's secure storage and is removed when you sign out. Attendance records are
kept until an administrator deletes them.</p>

<h2>Your choices</h2>
<p>You can refuse or turn off location access in your phone's settings, but you will not
be able to mark attendance without it. To see, correct or delete your information, email
<a href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a>. You can also remove GeoAttend's
access from your Google account settings.</p>

<p><a href="/">GeoAttend home</a></p>""",
)
