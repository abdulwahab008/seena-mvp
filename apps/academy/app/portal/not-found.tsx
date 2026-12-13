import { NotFoundScreen } from '@/components/screens/status-screens';

export default function PortalNotFound() {
  return (
    <NotFoundScreen
      homeHref="/portal"
      homeLabel="Back to the portal"
      message="There is nothing at this address. The link may be old or mistyped."
      secondary="اس پتے پر کچھ موجود نہیں۔ لنک پرانا یا غلط ہو سکتا ہے۔"
    />
  );
}
