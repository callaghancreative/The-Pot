# App Store privacy answers after adding crash reports

In App Store Connect > The Pot > App Privacy, edit the data types and add these
two under Diagnostics, once a build with crash reports is going out:

| Data type | Used for | Linked to the user? | Used for tracking? |
|---|---|---|---|
| Crash Data | App Functionality | No | No |
| Other Diagnostic Data | App Functionality | No | No |

Once a build with email login is going out, also add this under Contact Info:

| Data type | Used for | Linked to the user? | Used for tracking? |
|---|---|---|---|
| Email Address | App Functionality | Yes | No |

Leave the existing answers (names, gameplay content, user ID) as they are.
