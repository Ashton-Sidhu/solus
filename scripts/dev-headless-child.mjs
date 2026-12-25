// The launcher owns the write end. EOF also arrives when it dies without running its signal handlers.
process.stdin.once('end', () => process.kill(process.pid, 'SIGTERM'))
process.stdin.resume()
