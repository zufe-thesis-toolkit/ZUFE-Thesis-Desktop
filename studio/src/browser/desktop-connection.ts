import { ContainerModule, injectable } from '@theia/core/shared/inversify';
import { ConnectionManagementMessages } from '@theia/core/lib/common/messaging/connection-management';
import { ElectronWebSocketConnectionSource } from '@theia/core/lib/electron-browser/messaging/electron-ws-connection-source';

// Theia 1.78 queues an initial handshake when an expired session forces a
// new socket. Its connect handler then also tries to resume the old channel.
// The server accepts only the first handshake. The orphaned reply listener
// would reopen every RPC service twice on the next disconnect.
@injectable()
class DesktopConnection extends ElectronWebSocketConnectionSource {
  private starting = false;

  protected override negotiateInitialConnect(): void {
    this.starting = true;
    // Wait for the replacement transport instead of queuing a second request.
    if (this.socket.connected) super.negotiateInitialConnect();
  }

  protected override handleSocketConnected(): void {
    // These two handshake events belong to this connection source. A reply
    // interrupted by another disconnect must not run on the new transport.
    this.socket.off(ConnectionManagementMessages.INITIAL_CONNECT);
    this.socket.off(ConnectionManagementMessages.RECONNECT);
    if (this.starting) super.negotiateInitialConnect();
    else super.handleSocketConnected();
  }

  override connectNewChannel(): void {
    this.starting = false;
    super.connectNewChannel();
  }
}

// Must run before the preloader opens the window's first service connection.
export default new ContainerModule((_bind, _unbind, _isBound, rebind) => {
  rebind(ElectronWebSocketConnectionSource).to(DesktopConnection).inSingletonScope();
});
