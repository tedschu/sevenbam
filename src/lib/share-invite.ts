/** Normal dismissal resolves. Some share targets instead reject with a cancellation. */
export async function shareInviteLink(
  url: string,
  share: (content: { message: string; url: string }) => Promise<unknown>,
) {
  try {
    await share({ message: url, url });
  } catch (cause) {
    if (cause && typeof cause === 'object') {
      if ('name' in cause && cause.name === 'AbortError') return;
      // React Native encodes Apple's NSUserCancelledError as E + domain + code.
      if ('code' in cause && cause.code === 'ENSCOCOAERRORDOMAIN3072') return;
    }
    throw cause;
  }
}
