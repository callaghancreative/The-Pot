"""Run `eas build` for iOS with a pseudo-terminal, accepting EAS's default
answer at each prompt. This lets the first build create the Apple signing
credentials (with the App Store Connect API key from EXPO_ASC_* env vars),
which EAS will not do in --non-interactive mode.
GitHub sets CI=true, which also forces non-interactive mode, so it is unset."""
import sys
import time

import pexpect

cmd = 'env -u CI -u GITHUB_ACTIONS EAS_BUILD_NO_EXPO_GO_WARNING=true npx --yes eas-cli@latest build --platform ios --profile production --no-wait ' + ' '.join(sys.argv[1:])
child = pexpect.spawn('/bin/bash', ['-c', cmd], encoding='utf-8', timeout=900,
                      dimensions=(50, 200))
child.logfile_read = sys.stdout

while True:
    i = child.expect([r'Apple ID:', r'Password', '›', pexpect.EOF, pexpect.TIMEOUT])
    if i in (0, 1):
        print('\n::error::EAS asked for an Apple ID login; the App Store Connect API key was not used.')
        child.terminate(force=True)
        sys.exit(1)
    if i == 2:
        time.sleep(0.5)
        child.send('\r')
        continue
    if i == 4:
        print('\n::error::Timed out waiting for EAS. Last output:\n' + str(child.before)[-2000:])
        child.terminate(force=True)
        sys.exit(1)
    break

child.close()
sys.exit(child.exitstatus or 0)
