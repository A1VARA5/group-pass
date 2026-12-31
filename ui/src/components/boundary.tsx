import { Component, type ReactNode } from "react";

/** The record comes through a server that can send nonsense. Then this says so, instead of an empty page, and looks again with the next record. */
export class Boundary extends Component<{ record: unknown; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  componentDidCatch(error: unknown) { console.error(error); }
  componentDidUpdate(before: { record: unknown }) { if (this.state.broken && before.record !== this.props.record) this.setState({ broken: false }); }
  render() {
    return this.state.broken ? <p className="broken" role="alert">The public record makes no sense right now. Don't vote or count, and tell your organisers if it stays like this.</p> : this.props.children;
  }
}
