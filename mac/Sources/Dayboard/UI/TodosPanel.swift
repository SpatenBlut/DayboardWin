import SwiftUI

struct TodosPanel: View {
  @EnvironmentObject private var state: AppState

  @State private var draft = ""
  @FocusState private var draftFocused: Bool

  private var openCount: Int { state.todos.filter { !$0.done }.count }

  var body: some View {
    Panel(kind: .todos, count: openCount) {
      TextField("Neues Todo …", text: $draft)
        .textFieldStyle(.plain)
        .font(.body13)
        .focused($draftFocused)
        .padding(.horizontal, 11)
        .padding(.vertical, 8)
        .background {
          RoundedRectangle(cornerRadius: 10, style: .continuous)
            .fill(Palette.panel2)
        }
        .overlay {
          RoundedRectangle(cornerRadius: 9, style: .continuous)
            .strokeBorder(draftFocused ? Palette.accent.opacity(0.7) : Palette.border,
                          lineWidth: draftFocused ? 1 : Palette.hairline)
        }
        .animation(.easeOut(duration: 0.12), value: draftFocused)
        .padding(.horizontal, 10)
        .padding(.bottom, 10)
        .onSubmit {
          state.addTodo(draft)
          draft = ""
        }
        // ⌘N aus dem Menü setzt den Fokus hierher.
        .onChange(of: state.focusTodoRequest) { _, _ in draftFocused = true }
    } content: {
      VStack(spacing: 0) {
        PanelBody {
          if state.todos.isEmpty {
            EmptyNote(text: "Nichts offen. Oben eintippen und Enter drücken.")
          } else {
            ForEach(state.sortedTodos) { todo in
              TodoRow(todo: todo)
            }
          }
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.8), value: state.todos)

        if state.todos.contains(where: \.done) {
          Button("Erledigte entfernen") { state.clearDone() }
            .buttonStyle(ClearDoneStyle())
            .padding(.horizontal, 10)
            .padding(.bottom, 10)
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/* ------------------------------------------------------------------ zeile */

private struct TodoRow: View {
  let todo: Todo

  @EnvironmentObject private var state: AppState
  @State private var hovering = false
  @State private var editing = false
  @State private var draft = ""
  @FocusState private var editFocused: Bool

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      priorityBar
      checkbox

      if editing {
        TextField("", text: $draft)
          .textFieldStyle(.plain)
          .font(.body13)
          .focused($editFocused)
          .padding(.horizontal, 6)
          .padding(.vertical, 2)
          .background {
            RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Palette.panel2)
          }
          .overlay {
            RoundedRectangle(cornerRadius: 7, style: .continuous)
              .strokeBorder(Palette.accent.opacity(0.7), lineWidth: 1)
          }
          .onSubmit(commit)
          .onExitCommand { editing = false }
          .onChange(of: editFocused) { _, focused in if !focused { commit() } }
      } else {
        Text(todo.text)
          .font(.body13)
          .foregroundStyle(todo.done ? Palette.faint : Palette.text)
          .strikethrough(todo.done, color: Palette.faint)
          .lineSpacing(3)
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, minHeight: 24, alignment: .leading)
          .contentShape(Rectangle())
          .onTapGesture {
            draft = todo.text
            editing = true
            editFocused = true
          }
          .help("Klicken zum Bearbeiten")
      }

      deleteButton
    }
    .padding(.horizontal, 8)
    .padding(.vertical, 7)
    .background {
      RoundedRectangle(cornerRadius: 10, style: .continuous)
        .fill(Palette.panel2.opacity(hovering ? 1 : 0.5))
    }
    .animation(.easeOut(duration: 0.12), value: hovering)
    .onHover { hovering = $0 }
  }

  /// Farbbalken = Dringlichkeit, Klick schaltet weiter. Der Balken ist schmal,
  /// die Klickfläche darum herum absichtlich breiter.
  private var priorityBar: some View {
    Button { state.cyclePriority(todo) } label: {
      Capsule()
        .fill(todo.done ? Palette.border : priorityColor)
        .frame(width: 3.5)
        .frame(width: 12, height: 24, alignment: .center)
    }
    .buttonStyle(TapStyle(scale: 0.8))
    .help("\(todo.priority.label) – klicken zum Ändern")
  }

  private var checkbox: some View {
    Button { state.toggleDone(todo) } label: {
      Image(systemName: todo.done ? "checkmark.circle.fill" : "circle")
        .font(.system(size: 17, weight: todo.done ? .regular : .light))
        .foregroundStyle(todo.done ? Palette.accent : Palette.faint)
        .contentTransition(.symbolEffect(.replace))
        .symbolEffect(.bounce, options: .speed(1.4), value: todo.done)
        .frame(width: 24, height: 24)
    }
    .buttonStyle(TapStyle(scale: 0.85))
    .help(todo.done ? "Als offen markieren" : "Als erledigt markieren")
  }

  private var deleteButton: some View {
    Button { state.delete(todo) } label: {
      Image(systemName: "xmark.circle.fill")
        .font(.system(size: 13))
        .foregroundStyle(hovering ? Palette.faint : .clear)
        .frame(width: 24, height: 24)
    }
    .buttonStyle(TapStyle(scale: 0.85))
    .help("Löschen")
  }

  private func commit() {
    guard editing else { return }
    editing = false
    state.rename(todo, to: draft)
  }

  private var priorityColor: Color {
    switch todo.priority {
    case .low: return Palette.accent
    case .mid: return Palette.amber
    case .high: return Palette.red
    }
  }
}

private struct ClearDoneStyle: ButtonStyle {
  @State private var hovering = false

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 12))
      .foregroundStyle(hovering ? Palette.text : Palette.muted)
      .frame(maxWidth: .infinity)
      .padding(.vertical, 6)
      .background {
        RoundedRectangle(cornerRadius: 9, style: .continuous)
          .fill(hovering ? Palette.panel2 : .clear)
      }
      .overlay {
        RoundedRectangle(cornerRadius: 9, style: .continuous)
          .strokeBorder(hovering ? Palette.borderHover : Palette.border, lineWidth: Palette.hairline)
      }
      .contentShape(Rectangle())
      .scaleEffect(configuration.isPressed ? 0.985 : 1)
      .animation(.easeOut(duration: 0.12), value: hovering)
      .onHover { hovering = $0 }
  }
}
