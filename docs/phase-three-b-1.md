# Phase 3B-1: Owner Control Center

Sign in as the designated Owner, open `/admin`, and select **Owner Control Center**. The section is also available at `/admin?section=control-center`. Delegated Admins and Students cannot read or change platform settings. Authorization uses the existing verified Identity account and Owner configuration, not browser roles.

## Feature controls

The Owner can pause AI Assistant, Documents, Notes & notebooks, Flashcards, and Tasks & homework. Confirm each change in the dashboard. Disabling a feature does not delete records. The server blocks AI requests and document access (including direct download links), and removes paused workspace collections from responses. Saves to still-available collections preserve every paused collection in the database. Re-enable the feature to restore access. Basic search remains available for enabled sources; it runs in the browser and has no separate server switch. AI query expansion follows the AI Assistant setting. Timetable, focus, and other study tools do not have independent switches in this release.

## Maintenance and recovery

- Leave the start blank for immediate maintenance and the end blank for manual recovery. Times entered in the form are UTC, not the Owner's local timezone. If a window is scheduled, it starts at the specified instant and ends at the specified instant; the server evaluates these boundaries on every protected request without a scheduled job. The student notice displays the optional end in the viewer's local timezone.
- Maintenance blocks normal workspace APIs and delegated Admin operations. Identity sign-in, Google Sign-In, password recovery, and Owner access to `/admin` stay available. The public shell and static files still load. Visible signed-in tabs check for changes about once a minute and on focus; restrictions apply immediately to newly checked server requests. Already downloaded content and requests already admitted are not revoked.
- To end maintenance early or cancel a window, sign in as the Owner, open the Control Center, clear **Enable maintenance**, and confirm the change. To reopen a feature, select **Enable** beside it. If the stored policy is unreadable, use **Review recovery** to restore all managed features and turn off maintenance. Recovery changes configuration only. An outage affecting Identity or the database must be resolved before the dashboard can save changes.
- If a tab requests a reload after feature availability changes, reload to get the current workspace. The existing browser recovery flow preserves unsaved drafts for review or export. A draft made when a collection was hidden cannot replace that collection's restored cloud data.

The Control Center shows the most recent configuration operations, including their actor, time, result, and affected feature or maintenance state. Successful updates and audit records commit together. The custom message is shown to signed-in users during maintenance; it is not copied to the audit log.

## Deploy and verify

Publish using the project's existing Netlify deploy workflow. No new dependency, credential, scheduled job, or migration is required. Existing Owner setup is unchanged; see `docs/owner-administration.md` for the original configuration. After deploying, reload any workspace tabs left open on the previous application version before saving.

On the Deploy Preview, sign in as the Owner and a separate Student. Create a test note and upload a small test document. Disable Notes and Documents, verify the Student sees the unavailable notices and that direct API reads cannot return the paused content, then re-enable both and check that the same records return. Schedule a short UTC maintenance window and check that the Student loses access at the start, the Owner can still access the Control Center, and the student can return after the end. Check the audit entries and spot-check the existing reports, announcements, and monitoring views. Use the preview rather than pausing a live classroom to verify the controls.
